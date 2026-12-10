import { SQL } from "bun";

export function openDatabase(url: string, max: number): SQL {
  return new SQL(url, { max, connectionTimeout: 3, idleTimeout: 30 });
}

export async function checkDatabase(database: SQL, timeoutMs = 2000): Promise<void> {
  const query = database`SELECT 1`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Database readiness timed out."));
      query.cancel();
    }, timeoutMs);
  });

  try {
    await Promise.race([query, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
