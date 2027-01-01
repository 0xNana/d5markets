/**
 * Remembers what each row looked like when it was last committed, so a flush
 * only writes rows that differ. Postgres writes WAL for an UPDATE even when
 * every value is the same, which filled the database volume.
 */
export class WriteTracker {
  private committed = new Map<string, string>();

  begin(): { changed(key: string, row: unknown): boolean; commit(): void } {
    const next = new Map<string, string>();
    return {
      changed: (key, row) => {
        const fingerprint = JSON.stringify(row, (_k, value) =>
          typeof value === "bigint" ? `${value}n` : value,
        );
        next.set(key, fingerprint);
        return this.committed.get(key) !== fingerprint;
      },
      // Rows that left the snapshot drop out, so this stays as large as the state.
      commit: () => {
        this.committed = next;
      },
    };
  }

  /** After a failed flush, write everything again: the database may have changed. */
  reset(): void {
    this.committed = new Map();
  }
}
