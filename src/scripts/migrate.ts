import fs from "node:fs/promises";
import path from "node:path";
import pool from "../config/database";

const migrate = async (): Promise<void> => {
  const connection = await pool.getConnection();
  try {
    await connection.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        migration_name VARCHAR(255) NOT NULL UNIQUE,
        executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    const directory = path.resolve(process.cwd(), "migrations");
    const files = (await fs.readdir(directory))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    const [rows] = await connection.query(
      "SELECT migration_name FROM schema_migrations"
    );
    const applied = new Set(
      (rows as Array<{ migration_name: string }>).map((row) => row.migration_name)
    );
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await fs.readFile(path.join(directory, file), "utf8");
      await connection.beginTransaction();
      try {
        await connection.query(sql);
        await connection.execute(
          "INSERT INTO schema_migrations (migration_name) VALUES (?)",
          [file]
        );
        await connection.commit();
        console.log(`Applied migration: ${file}`);
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    }
  } finally {
    connection.release();
    await pool.end();
  }
};

migrate().catch((error: unknown) => {
  console.error("Notification Service migration failed:", error);
  process.exitCode = 1;
});
