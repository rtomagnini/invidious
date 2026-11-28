'use strict';

(function () {
    const tracking = document.getElementById('watch-progress');
    if (!tracking) return;

    const threshold = 0.9;
    const maxVideos = 50;
    const maxSavedRanges = 64;
    const storageKey = tracking.dataset.storageKey;
    const videoId = video_data.id;
    const endpoint = '/watch_ajax?action=complete_playback&redirect=false&id=' + encodeURIComponent(videoId);
    const body = new URLSearchParams({csrf_token: tracking.dataset.csrfToken});

    let ranges = [];
    let nextSave = 0;
    let nextAttempt = 0;
    let pending = false;
    let completed = false;

    function readProgress() {
        if (!storageKey) return {};
        try {
            const records = JSON.parse(localStorage.getItem(storageKey));
            return records && typeof records === 'object' && !Array.isArray(records) ? records : {};
        } catch {
            return {};
        }
    }

    function writeProgress(records) {
        if (!storageKey) return;
        try {
            localStorage.setItem(storageKey, JSON.stringify(records));
        } catch {
            // Playback tracking still works on the current page without storage.
        }
    }

    function mergeRanges(parts, duration) {
        const valid = parts.filter(range => Array.isArray(range) && range.length === 2 &&
            Number.isFinite(range[0]) && Number.isFinite(range[1]) &&
            range[0] >= 0 && range[0] < duration && range[1] > range[0]);
        valid.sort((a, b) => a[0] - b[0]);
        const merged = [];
        for (const [start, rawEnd] of valid) {
            const end = Math.min(rawEnd, duration);
            const last = merged[merged.length - 1];
            if (last && start <= last[1]) {
                last[1] = Math.max(last[1], end);
            } else {
                merged.push([start, end]);
            }
        }
        return merged;
    }

    function saveProgress(records) {
        // A replayed or overlapping segment only counts once.
        const saved = ranges.slice().sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
        delete records[videoId];
        records[videoId] = saved.slice(0, maxSavedRanges);
        for (const id of Object.keys(records).slice(0, -maxVideos)) delete records[id];
        writeProgress(records);
    }

    function completePlayback() {
        pending = true;
        nextAttempt = Date.now() + 10000;
        fetch(endpoint, {method: 'POST', body, keepalive: true, redirect: 'error'})
            .then(response => {
                if (!response.ok && response.status !== 403) return;
                completed = true;
                const records = readProgress();
                delete records[videoId];
                writeProgress(records);
            })
            .catch(() => {
                // A subsequent playback event can retry after a transient failure.
            })
            .finally(() => { pending = false; });
    }

    function update(forceSave) {
        if (completed || player.seeking()) return;

        const media = player.el().querySelector('video.vjs-tech, audio.vjs-tech');
        const played = media?.played;
        const duration = Math.max(video_data.length_seconds, player.duration());
        if (!played?.length || !Number.isFinite(duration) || duration <= 0) return;

        const parts = ranges.slice();
        for (let i = 0; i < played.length; i++) {
            parts.push([played.start(i), played.end(i)]);
        }

        const now = Date.now();
        const save = storageKey && (forceSave || now >= nextSave);
        const records = save ? readProgress() : {};
        const previous = records[videoId];
        if (Array.isArray(previous)) parts.push(...previous);

        ranges = mergeRanges(parts, duration);
        if (save && ranges.length) {
            saveProgress(records);
            nextSave = now + 5000;
        }

        const watched = ranges.reduce((total, [start, end]) => total + (end - start), 0);
        if (watched >= duration * threshold && !pending && now >= nextAttempt) {
            completePlayback();
        }
    }

    player.on('timeupdate', () => update(false));
    player.on(['pause', 'ended'], () => update(true));
    window.addEventListener('pagehide', () => update(true));
})();
