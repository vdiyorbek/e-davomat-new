jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  Interval: () => () => undefined,
  Timeout: () => () => undefined,
  CronExpression: {},
  ScheduleModule: {},
}));
const create = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: class {
    interactions = { create };
  },
}));

import { AssessmentDifficulty, AssessmentType } from './assessment.entity';
import {
  AiGenerationError,
  AiTestGeneratorService,
} from './ai-test-generator.service';

const question = (n: number) => ({
  question: `Savol ${n}?`,
  options: [`a${n}`, `b${n}`, `c${n}`, `d${n}`],
  correctIndex: 1,
  explanation: 'Izoh',
  topicIndex: 1,
});
const output = (count: number) => ({
  output_text: JSON.stringify({
    questions: Array.from({ length: count }, (_, i) => question(i + 1)),
  }),
});

const input = {
  type: AssessmentType.BSB,
  subject: 'Matematika',
  gradeLevel: 5,
  languageCode: 'uz',
  difficulty: AssessmentDifficulty.MEDIUM,
  questionCount: 5,
  topics: [{ index: 1, title: 'Kasrlar', chapterTitle: null }],
  pdf: null,
};

describe('AI test generatori', () => {
  let service: AiTestGeneratorService;
  const make = (env: Record<string, string | undefined>) =>
    new AiTestGeneratorService(
      { get: (key: string) => env[key] } as never,
      {
        apiKey: () => env.GEMINI_API_KEY ?? '',
        model: () => env.GEMINI_MODEL ?? 'gemini-3.8-flash',
      } as never,
    );

  beforeEach(() => {
    create.mockReset();
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    service = make({ GEMINI_API_KEY: 'k' });
  });
  afterEach(() => jest.useRealTimers());

  it('kalit bo‘lmasa aniq xato beradi', async () => {
    await expect(make({}).generate(input)).rejects.toThrow(
      'Gemini API kaliti sozlanmagan',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('kerakli sondagi savolni qaytaradi (ortiqchasi kesiladi)', async () => {
    create.mockResolvedValue(output(8));
    const questions = await service.generate(input);
    expect(questions).toHaveLength(5);
    expect(questions.every((q) => q.options.length === 4)).toBe(true);
  });

  it('vaqtinchalik xatoda (503) bir marta qayta uriniladi', async () => {
    create
      .mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503 }))
      .mockResolvedValueOnce(output(6));
    const promise = service.generate(input);
    await jest.advanceTimersByTimeAsync(3500);
    await expect(promise).resolves.toHaveLength(5);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('limit (429) da qayta urinilmaydi', async () => {
    create.mockRejectedValue(Object.assign(new Error('x'), { status: 429 }));
    await expect(service.generate(input)).rejects.toThrow('limiti tugadi');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('kam savol qaytsa bir marta qayta uriniladi, keyin xato', async () => {
    create.mockResolvedValue(output(1));
    const promise = service.generate(input).catch((e: unknown) => e);
    await jest.advanceTimersByTimeAsync(3500);
    const error = await promise;
    expect(error).toBeInstanceOf(AiGenerationError);
    expect((error as Error).message).toContain('yetarli sifatli savol');
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('javob kelmay osilib qolsa — kutish muddatidan keyin xato (osilib turmaydi)', async () => {
    create.mockReturnValue(new Promise(() => undefined));
    const promise = service.generate(input).catch((e: unknown) => e);
    await jest.advanceTimersByTimeAsync(400_000);
    const error = await promise;
    expect((error as Error).message).toContain('javob bermadi');
    expect(create).toHaveBeenCalledTimes(2);
  });
});
