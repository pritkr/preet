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

    data class PersistedPermission(
        val uri: String,
        val isReadPermission: Boolean,
        val persistedTimeMillis: Long,
    )

    data class ReconciliationReport(
        val folders: List<SafFolderRecord>,
        val activeCount: Int,
        val revokedCount: Int,
        val preservedDbRowsCount: Int,
    )

    /**
     * Returns true when a `ContentResolver.persistedUriPermissions` entry grants active,
     * persisted read access (`isReadPermission == true`, valid `persistedTime > 0`, and
     * valid `content://` tree URI).
     */
    fun isPersistableReadPermission(permission: PersistedPermission): Boolean =
        permission.isReadPermission &&
            permission.persistedTimeMillis > 0L &&
            isValidTreeUri(permission.uri)

    /**
     * Filters host `UriPermission` records down to valid, actively persisted readable tree URIs.
     */
    fun filterPersistableReadableUris(permissions: Collection<PersistedPermission>): Set<String> =
        permissions
            .asSequence()
            .filter(::isPersistableReadPermission)
            .map { it.uri }
            .toSet()

    /**
     * Reconciles stored SAF folders against the currently persisted readable tree URIs
     * (from `ContentResolver.persistedUriPermissions`).
     * Revoked or invalid folders transition cleanly to [FolderState.PERMISSION_REVOKED]
     * while keeping all indexed track and playlist counts intact.
     */
    fun reconcilePersistedPermissions(
        folders: List<SafFolderRecord>,
        persistedReadableTreeUris: Set<String>,
    ): List<SafFolderRecord> = folders.map { folder ->
        if (isValidTreeUri(folder.treeUri) && persistedReadableTreeUris.contains(folder.treeUri)) {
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
     * Validates that a SAF tree URI uses the `content://` scheme, has a non-empty authority,
     * contains no control characters or unencoded whitespace, and contains no `..` path traversal
     * segments.
     */
    fun isValidTreeUri(treeUri: String): Boolean {
        val schemePrefix = "content://"
        if (!treeUri.startsWith(schemePrefix)) return false
        val rest = treeUri.substring(schemePrefix.length)
        if (rest.isEmpty()) return false
        if (rest.any { it.code <= 0x20 || it.code == 0x7f || it.isWhitespace() }) return false
        val slashIndex = rest.indexOf('/')
        val authority = if (slashIndex >= 0) rest.substring(0, slashIndex) else rest
        if (authority.isEmpty()) return false
        if (slashIndex >= 0) {
            val pathPart = rest.substring(slashIndex + 1).substringBefore('?').substringBefore('#')
            if (pathPart.split('/').any { seg ->
                    seg == ".." || seg.equals("%2e%2e", ignoreCase = true) ||
                        seg.equals("%2e.", ignoreCase = true) || seg.equals(".%2e", ignoreCase = true)
                }
            ) {
                return false
            }
        }
        return true
    }

    /**
     * Cold-start reconciliation: ignores malformed persisted URIs, reconciles folder
     * permissions, and reports counts while preserving revoked folders' DB rows.
     */
    fun revalidateOnColdStart(
        folders: List<SafFolderRecord>,
        persistedReadableTreeUris: Set<String>,
    ): ReconciliationReport {
        val validUris = persistedReadableTreeUris.filter(::isValidTreeUri).toSet()
        val reconciled = reconcilePersistedPermissions(folders, validUris)
        val activeCount = reconciled.count { it.state == FolderState.ACTIVE }
        val revokedCount = reconciled.count { it.state == FolderState.PERMISSION_REVOKED }
        val preservedDbRowsCount = reconciled
            .filter { it.state == FolderState.PERMISSION_REVOKED && it.preservesDbRows }
            .sumOf { it.indexedTrackCount }
        return ReconciliationReport(
            folders = reconciled,
            activeCount = activeCount,
            revokedCount = revokedCount,
            preservedDbRowsCount = preservedDbRowsCount,
        )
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
