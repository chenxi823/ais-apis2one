export interface ActivityEntry {
  id: number;
  timestamp: string;
  protocol: "gemini" | "openai";
  method: string;
  path: string;
  model: string | null;
  status: number | null;
  latencyMs: number;
  attempts: number;
  failovers: number;
  keyId: number | null;
  keyLabel: string | null;
  keyName: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
  totalTokens: number | null;
  note: string | null;
}

export class ActivityLog {
  private readonly entries: ActivityEntry[] = [];
  private nextId = 1;

  constructor(private readonly capacity = 50) {}

  add(entry: Omit<ActivityEntry, "id" | "timestamp">, now = Date.now()): ActivityEntry {
    const full: ActivityEntry = {
      id: this.nextId++,
      timestamp: new Date(now).toISOString(),
      ...entry,
    };
    this.entries.unshift(full);
    if (this.entries.length > this.capacity) {
      this.entries.length = this.capacity;
    }
    return full;
  }

  list(): ActivityEntry[] {
    return this.entries.slice();
  }

  update(id: number, changes: Partial<Omit<ActivityEntry, "id" | "timestamp">>): void {
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index !== -1) this.entries[index] = { ...this.entries[index]!, ...changes };
  }

  clear(): void {
    this.entries.length = 0;
  }
}
