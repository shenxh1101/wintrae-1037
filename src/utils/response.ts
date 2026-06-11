import { Response } from 'express';

export interface ApiResponse<T = any> {
  code: number;
  message: string;
  data?: T;
  total?: number;
  timestamp: string;
}

export function success<T>(res: Response, data?: T, message: string = 'success', total?: number) {
  const response: ApiResponse<T> = {
    code: 0,
    message,
    timestamp: new Date().toISOString()
  };
  if (data !== undefined) {
    response.data = data;
  }
  if (total !== undefined) {
    response.total = total;
  }
  return res.json(response);
}

export function fail(res: Response, message: string = 'error', code: number = 400, statusCode: number = 400) {
  const response: ApiResponse = {
    code,
    message,
    timestamp: new Date().toISOString()
  };
  return res.status(statusCode).json(response);
}

export function paginate<T>(res: Response, list: T[], total: number, message: string = 'success') {
  return success(res, { list, total }, message);
}
