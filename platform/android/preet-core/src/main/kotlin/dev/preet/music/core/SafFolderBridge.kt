package dev.preet.music.core

/**
 * Android Storage Access Framework (SAF) local-folder permission & sidecar `.lrc` bridge.
 *
 * Invariants (N31):
 * - Reconciles persisted SAF tree URI permissions on startup/resume.
 * - Revoked permissions transition the folder entry to [FolderState.PERMISSION_REVOKED]
 *   with [preservesDbRows] = true — NEVER deleting indexed DB track metadata or playlists.
 * - Discovers sibling `.lrc` sidecar files alongside local audio files.
 */
object SafFolderBridge {

    enum class FolderState {
        ACTIVE,
        SCANNING,
        PERMISSION_REVOKED,
        MISSING,
    }

    data class SafFolderRecord(
        val folderId: String,
        val treeUri: String,
        val displayName: String,
        val state: FolderState,
        val indexedTrackCount: Int,
        val indexedPlaylistCount: Int,
        val preservesDbRows: Boolean = true,
    )

    data class SidecarLrcCandidate(
        val audioDisplayName: String,
        val sidecarLrcName: String,
    )

    /**
     * Reconciles stored SAF folders against the currently persisted readable tree URIs
     * (from `ContentResolver.persistedUriPermissions`).
     * Revoked folders transition cleanly to [FolderState.PERMISSION_REVOKED] while keeping
     * all indexed track and playlist counts intact.
     */
    fun reconcilePersistedPermissions(
        folders: List<SafFolderRecord>,
        persistedReadableTreeUris: Set<String>,
    ): List<SafFolderRecord> = folders.map { folder ->
        if (persistedReadableTreeUris.contains(folder.treeUri)) {
            val restoredState = if (folder.state == FolderState.PERMISSION_REVOKED) {
                FolderState.ACTIVE
            } else {
                folder.state
            }
            folder.copy(state = restoredState, preservesDbRows = true)
        } else {
            folder.copy(
                state = FolderState.PERMISSION_REVOKED,
                preservesDbRows = true,
            )
        }
    }

    /**
     * Derives the expected sibling `.lrc` sidecar filename for an audio file display name
     * (e.g. `01 - Raag Yaman.flac` -> `01 - Raag Yaman.lrc`).
     */
    fun deriveSidecarLrcName(audioDisplayName: String): String {
        if (audioDisplayName.isEmpty()) return ""
        val lastSep = maxOf(audioDisplayName.lastIndexOf('/'), audioDisplayName.lastIndexOf('\\'))
        val lastDot = audioDisplayName.lastIndexOf('.')
        val stemEnd = if (lastDot > lastSep + 1 || (lastSep == -1 && lastDot > 0)) {
            lastDot
        } else {
            audioDisplayName.length
        }
        return audioDisplayName.substring(0, stemEnd) + ".lrc"
    }

    fun matchSidecarCandidate(audioDisplayName: String): SidecarLrcCandidate =
        SidecarLrcCandidate(
            audioDisplayName = audioDisplayName,
            sidecarLrcName = deriveSidecarLrcName(audioDisplayName),
        )
}
