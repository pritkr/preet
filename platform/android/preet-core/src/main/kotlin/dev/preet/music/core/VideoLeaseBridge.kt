package dev.preet.music.core

/**
 * Android Media3 exclusive Video Watch lease coordinator (P4).
 *
 * Enforces the locked VideoPresentationLease invariants on Android:
 * - AuthMode.AnonymousOnly only (never attaches signed-in cookies or account headers).
 * - N27: Video surface / Media3 ExoPlayer must finish preparing BEFORE music audio
 *   is relinquished and the DSP limiter is flushed (zero overlapping audio).
 * - N25: Client/surface disconnect auto-revokes the lease and settles to IDLE in one step.
 * - N26: Music resumes on close ONLY if music was playing beforehand, restoration was
 *   not cancelled by a newer pause/stop/queue/session action, and `queueRev` is unchanged.
 */
class VideoLeaseBridge(
    private val dspProcessor: PreetDspAudioProcessor,
) {
    enum class AuthMode {
        SIGNED_IN,
        ANONYMOUS_ONLY,
    }

    enum class LeaseState {
        IDLE,
        REQUESTING,
        GRANTED,
        OWNED_ELSEWHERE,
        REVOKED,
        CLOSED,
    }

    data class CaptionTrack(
        val trackId: String,
        val languageCode: String,
        val label: String,
        val isRtl: Boolean = false,
    )

    data class VideoChapter(
        val index: Int,
        val title: String,
        val startMs: Long,
        val endMs: Long,
    )

    data class CloseResult(
        val state: LeaseState,
        val shouldRestoreMusic: Boolean,
    )

    private val lock = Any()
    private var state: LeaseState = LeaseState.IDLE
    private var holderSessionId: Long = 0L
    private var leaseGen: Long = 0L
    private var backendReady: Boolean = false
    private var audioRelinquished: Boolean = false
    private var priorWasPlaying: Boolean = false
    private var priorQueueRev: Long = 0L
    private var restoreCancelled: Boolean = false

    private var captionsEnabled: Boolean = false
    private var activeCaptionId: String? = null
    private var captionTracks: List<CaptionTrack> = emptyList()
    private var chapters: List<VideoChapter> = emptyList()

    fun currentState(): LeaseState = synchronized(lock) { state }
    fun currentLeaseGeneration(): Long = synchronized(lock) { leaseGen }

    /** Requests an exclusive Watch lease. Rejects any non-AnonymousOnly request. */
    fun requestLease(
        sessionId: Long,
        authMode: AuthMode,
        priorMusicPlaying: Boolean,
        priorQueueRev: Long,
    ): LeaseState = synchronized(lock) {
        require(authMode == AuthMode.ANONYMOUS_ONLY) {
            "Video Watch mode strictly requires AuthMode.ANONYMOUS_ONLY"
        }
        when (state) {
            LeaseState.IDLE, LeaseState.CLOSED -> {
                leaseGen += 1L
                holderSessionId = sessionId
                this.priorWasPlaying = priorMusicPlaying
                this.priorQueueRev = priorQueueRev
                restoreCancelled = false
                backendReady = false
                audioRelinquished = false
                state = LeaseState.REQUESTING
            }
            LeaseState.REQUESTING, LeaseState.GRANTED, LeaseState.OWNED_ELSEWHERE -> {
                state = LeaseState.OWNED_ELSEWHERE
            }
            LeaseState.REVOKED -> {
                throw IllegalStateException("Cannot request video lease while in REVOKED state")
            }
        }
        state
    }

    /** N27 step 1: Marks the Media3 video player prepared before music relinquishes audio. */
    fun markBackendReady(): LeaseState = synchronized(lock) {
        check(state == LeaseState.REQUESTING || (state == LeaseState.OWNED_ELSEWHERE && !audioRelinquished)) {
            "Backend readiness can only be marked while preparing"
        }
        backendReady = true
        if (audioRelinquished) {
            state = LeaseState.GRANTED
        }
        state
    }

    /** N27 step 2: Flushes DSP audio and grants exclusive video playback only after backend is ready. */
    fun confirmAudioRelinquished(): LeaseState = synchronized(lock) {
        check(backendReady) { "N27 violation: video backend must be ready before relinquishing audio" }
        dspProcessor.flush()
        audioRelinquished = true
        state = LeaseState.GRANTED
        state
    }

    /** N26: Cancels pending music restoration after a newer pause/stop/queue/session action. */
    fun cancelMusicRestore() = synchronized(lock) {
        restoreCancelled = true
    }

    /** Closes the active video lease and returns whether music playback should resume (N26). */
    fun closeLease(sessionId: Long, currentQueueRev: Long): CloseResult = synchronized(lock) {
        check(holderSessionId == sessionId) { "Only the active video lease holder may close it" }
        val restore = priorWasPlaying && !restoreCancelled && currentQueueRev == priorQueueRev
        state = LeaseState.CLOSED
        holderSessionId = 0L
        backendReady = false
        audioRelinquished = false
        CloseResult(state = state, shouldRestoreMusic = restore)
    }

    /** N25: Surface/client disconnect auto-revokes and settles to IDLE in one step. */
    fun onClientDisconnect(sessionId: Long): LeaseState = synchronized(lock) {
        if (holderSessionId == sessionId &&
            (state == LeaseState.REQUESTING || state == LeaseState.GRANTED || state == LeaseState.OWNED_ELSEWHERE)
        ) {
            holderSessionId = 0L
            backendReady = false
            audioRelinquished = false
            state = LeaseState.IDLE
        }
        state
    }

    fun setCaptions(tracks: List<CaptionTrack>) = synchronized(lock) {
        captionTracks = tracks
        if (activeCaptionId != null && tracks.none { it.trackId == activeCaptionId }) {
            activeCaptionId = null
            captionsEnabled = false
        }
    }

    fun selectCaption(trackId: String?): Boolean = synchronized(lock) {
        if (trackId == null) {
            captionsEnabled = false
            return@synchronized true
        }
        if (captionTracks.none { it.trackId == trackId }) {
            return@synchronized false
        }
        activeCaptionId = trackId
        captionsEnabled = true
        true
    }

    fun isCaptionsEnabled(): Boolean = synchronized(lock) { captionsEnabled }
    fun activeCaptionTrackId(): String? = synchronized(lock) { activeCaptionId }

    fun setChapters(items: List<VideoChapter>) = synchronized(lock) {
        chapters = items
    }

    fun chapterAt(positionMs: Long): VideoChapter? = synchronized(lock) {
        chapters.lastOrNull { positionMs >= it.startMs && (it.endMs == 0L || positionMs < it.endMs) }
    }
}
