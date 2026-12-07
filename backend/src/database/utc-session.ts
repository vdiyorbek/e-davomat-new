import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';

interface MysqlModule {
  createPool: (options: unknown) => PoolLike;
}
interface PoolLike {
  on: (
    event: 'connection',
    listener: (connection: { query: (sql: string) => void }) => void,
  ) => unknown;
}

/**
 * Ilovaning har bir MySQL ulanishi UTC vaqt mintaqasida ishlaydi.
 *
 * Ilova sanalarni UTC sifatida yozadi va o‘qiydi (`timezone: 'Z'`). Server mahalliy vaqtda
 * (masalan, Toshkent) ishlasa, `NOW()` / `CURRENT_TIMESTAMP` bilan yozilgan vaqtlar 5 soat
 * farq qilib, ekranda noto‘g‘ri ko‘rinardi va `eventAt >= NOW() - INTERVAL …` kabi solishtirishlar
 * buzilardi. `SET time_zone` faqat shu ulanishga ta’sir qiladi — bazani ishlatayotgan boshqa
 * dasturlar (masalan, eski platforma) o‘zgarmaydi.
 */
export const UTC_SESSION_SQL = "SET time_zone = '+00:00'";

export async function createUtcDataSource(
  options: DataSourceOptions,
): Promise<DataSource> {
  const dataSource = new DataSource(options);
  const driver = dataSource.driver as unknown as { mysql: MysqlModule };
  const original = driver.mysql;
  // Faqat shu drayver uchun: umumiy mysql2 modulini o‘zgartirmaymiz.
  driver.mysql = {
    ...original,
    createPool: (poolOptions: unknown) => {
      const pool = original.createPool(poolOptions);
      pool.on('connection', (connection) => {
        connection.query(UTC_SESSION_SQL);
      });
      return pool;
    },
  };
  return dataSource.initialize();
}
