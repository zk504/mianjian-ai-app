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
