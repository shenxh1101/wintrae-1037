import { Request, Response, NextFunction } from 'express';
import { fail } from '../utils/response';

export class AppError extends Error {
  public code: number;
  public statusCode: number;

  constructor(message: string, code: number = 400, statusCode: number = 400) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function errorHandler(err: Error, req: Request, res: Response, next: NextFunction) {
  console.error('[Error]', err.message, err.stack);
  
  if (err instanceof AppError) {
    return fail(res, err.message, err.code, err.statusCode);
  }
  
  if (err.name === 'SyntaxError' && err.message.includes('JSON')) {
    return fail(res, '请求JSON格式错误', 400, 400);
  }
  
  return fail(res, '服务器内部错误', 500, 500);
}

export function notFoundHandler(req: Request, res: Response) {
  return fail(res, `接口 ${req.method} ${req.path} 不存在`, 404, 404);
}

export default errorHandler;
