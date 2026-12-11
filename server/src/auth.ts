import type { NextFunction, Request, Response } from 'express';
import { findUserById, userFromToken } from './db.js';

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  req.user = token ? userFromToken(token) : undefined;
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ message: '请先登录' });
    return;
  }
  next();
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: '请先登录' });
      return;
    }
    if (!req.user.roles.some((role) => roles.includes(role))) {
      res.status(403).json({ message: '无权限访问' });
      return;
    }
    next();
  };
}

export function isAdmin(user: Express.Request['user']): boolean {
  return Boolean(user?.roles.some((role) => role === 'operator' || role === 'superadmin'));
}

export function refreshUser(req: Request): void {
  if (req.user) {
    const latest = findUserById(req.user.id);
    if (latest) req.user = latest;
  }
}
