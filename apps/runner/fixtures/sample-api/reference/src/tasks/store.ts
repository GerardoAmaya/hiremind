import { randomUUID } from 'node:crypto';

export interface Task {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}

export interface ListOptions {
  status?: 'done' | 'pending';
  limit?: number;
  offset?: number;
}

/** In-memory repository: the API runs on a read-only file system. */
export class TaskStore {
  private readonly tasks = new Map<string, Task>();

  create(title: string): Task {
    const task: Task = {
      id: randomUUID(),
      title,
      done: false,
      createdAt: new Date().toISOString(),
    };
    this.tasks.set(task.id, task);
    return task;
  }

  get(id: string): Task | undefined {
    return this.tasks.get(id);
  }

  list(options: ListOptions = {}): { items: Task[]; total: number } {
    let items = [...this.tasks.values()];
    if (options.status) items = items.filter((t) => t.done === (options.status === 'done'));
    const total = items.length;
    const offset = options.offset ?? 0;
    const end = options.limit === undefined ? undefined : offset + options.limit;
    return { items: items.slice(offset, end), total };
  }

  update(id: string, patch: Partial<Pick<Task, 'title' | 'done'>>): Task | undefined {
    const task = this.tasks.get(id);
    if (!task) return undefined;
    const updated = { ...task, ...patch };
    this.tasks.set(id, updated);
    return updated;
  }

  delete(id: string): boolean {
    return this.tasks.delete(id);
  }
}
