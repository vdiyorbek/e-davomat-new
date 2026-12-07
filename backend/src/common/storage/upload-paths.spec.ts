import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  matchUuidPdf,
  readUploadFile,
  removeUploadFile,
  uploadDbPath,
} from './upload-paths';

const UUID = '0b1c2d3e-4f50-4162-8374-95a6b7c8d9e0';
const FOLDER = 'spec-upload-paths';

describe('upload-paths', () => {
  afterAll(async () => {
    await rm(join(process.cwd(), 'uploads', FOLDER), {
      recursive: true,
      force: true,
    });
  });

  it('yangi manzil uploads/ bilan boshlanadi', () => {
    expect(uploadDbPath('attendance-excuses', 'a.pdf')).toBe(
      'uploads/attendance-excuses/a.pdf',
    );
  });

  it('uploads/ DB manzilini taniydi, begona va eski manzilni rad etadi', () => {
    expect(matchUuidPdf('x', `uploads/x/${UUID}.pdf`)).toBe(UUID);
    expect(matchUuidPdf('x', `private_uploads/x/${UUID}.pdf`)).toBeNull();
    expect(matchUuidPdf('x', `uploads/y/${UUID}.pdf`)).toBeNull();
    expect(matchUuidPdf('x', `uploads/x/../${UUID}.pdf`)).toBeNull();
    expect(matchUuidPdf('x', '/etc/passwd')).toBeNull();
  });

  it('uploads/ dan o‘qiydi va o‘chiradi', async () => {
    await mkdir(join(process.cwd(), 'uploads', FOLDER), { recursive: true });
    await writeFile(
      join(process.cwd(), 'uploads', FOLDER, `${UUID}.pdf`),
      'new',
    );
    expect((await readUploadFile(FOLDER, `${UUID}.pdf`)).toString()).toBe(
      'new',
    );
    await removeUploadFile(FOLDER, `${UUID}.pdf`);
    await expect(readUploadFile(FOLDER, `${UUID}.pdf`)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});
