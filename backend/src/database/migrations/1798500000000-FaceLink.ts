import { MigrationInterface, QueryRunner } from 'typeorm';

export class FaceLink1798500000000 implements MigrationInterface {
  name = 'FaceLink1798500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // O‘quvchi rasmining yuz «izi» (embedding): ota-ona rasmini solishtirish uchun, rasm o‘zgarsa qayta hisoblanadi.
    await queryRunner.query(`
      CREATE TABLE \`person_face_embeddings\` (
        \`personId\` int unsigned NOT NULL,
        \`photoUrl\` varchar(255) NULL,
        \`embedding\` blob NULL,
        \`updatedAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`personId\`)
      ) ENGINE=InnoDB
    `);
    // Rasm bilan ulash urinishlari: natijalar bo‘yicha chegarani to‘g‘rilash va nazorat uchun.
    await queryRunner.query(`
      CREATE TABLE \`face_link_attempts\` (
        \`id\` bigint unsigned NOT NULL AUTO_INCREMENT,
        \`telegramUserId\` bigint NOT NULL,
        \`phoneKey\` varchar(9) NULL,
        \`birthDate\` date NULL,
        \`candidates\` smallint unsigned NOT NULL DEFAULT 0,
        \`best\` smallint NULL,
        \`second\` smallint NULL,
        \`outcome\` varchar(16) NOT NULL,
        \`personId\` int unsigned NULL,
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        KEY \`IDX_face_link_attempts_created\` (\`createdAt\`),
        KEY \`IDX_face_link_attempts_user\` (\`telegramUserId\`, \`createdAt\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `face_link_attempts`');
    await queryRunner.query('DROP TABLE `person_face_embeddings`');
  }
}
