import axios from 'axios';
import { TelegramApiService } from './telegram-api.service';

jest.mock('axios', () => {
  const actual = jest.requireActual<typeof import('axios')>('axios');
  return { ...actual, __esModule: true, default: { post: jest.fn() } };
});

const post = (axios as unknown as { post: jest.Mock }).post;
const connectError = (code: string) =>
  Object.assign(new Error(code), { isAxiosError: true, code });

describe('TelegramApiService ulanish xatolari', () => {
  beforeAll(() => {
    process.env.TELEGRAM_BOT_TOKEN = 'T';
    process.env.TELEGRAM_TOKEN = 'T';
  });
  beforeEach(() => post.mockReset());

  it('ETIMEDOUT bo‘lsa qayta urinadi', async () => {
    post
      .mockRejectedValueOnce(connectError('ETIMEDOUT'))
      .mockResolvedValueOnce({ data: { ok: true, result: { id: 1 } } });
    await expect(new TelegramApiService().call('getMe')).resolves.toEqual({
      id: 1,
    });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('ECONNABORTED qayta urinilmaydi', async () => {
    post.mockRejectedValue(connectError('ECONNABORTED'));
    await expect(
      new TelegramApiService().call('sendMessage'),
    ).rejects.toBeDefined();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
