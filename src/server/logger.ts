type Level = "info" | "warn" | "error";

const write = (level: Level, msg: string): void => {
  const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${msg}\n`;
  (level === "info" ? process.stdout : process.stderr).write(line);
};

export const logger = {
  info: (msg: string) => write("info", msg),
  warn: (msg: string) => write("warn", msg),
  error: (msg: string) => write("error", msg),
};
