declare module 'word-extractor' {
  export default class WordExtractor {
    extract(source: string | Buffer): Promise<{ getBody(): string }>;
  }
}

declare module 'mammoth' {
  export function extractRawText(input: { path?: string; buffer?: Buffer }): Promise<{
    value: string;
    messages: unknown[];
  }>;
}

declare namespace Express {
  interface Request {
    user?: {
      id: number;
      username: string;
      name: string;
      status: string;
      roles: string[];
    };
  }
}
