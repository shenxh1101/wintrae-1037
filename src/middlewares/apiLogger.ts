import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { run } from '../database/connection';

export function apiLogger(req: Request, res: Response, next: NextFunction) {
  const startTime = Date.now();
  const id = uuidv4();
  
  const method = req.method;
  const path = req.path;
  const queryParams = JSON.stringify(req.query || {});
  const clientIp = req.ip || req.socket.remoteAddress || '';
  const userAgent = req.headers['user-agent'] || '';
  
  let requestBody = '';
  if (req.body && Object.keys(req.body).length > 0) {
    try {
      requestBody = JSON.stringify(req.body);
    } catch {
      requestBody = '[binary data]';
    }
  }
  
  const originalSend = res.json;
  let responseBody = '';
  
  res.json = function(body: any) {
    responseBody = typeof body === 'string' ? body : JSON.stringify(body);
    return originalSend.call(this, body);
  };
  
  res.on('finish', () => {
    const duration = Date.now() - startTime;
    try {
      run(`
        INSERT INTO api_logs 
          (id, method, path, query_params, request_body, response_status, 
           response_body, client_ip, user_agent, duration, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `, [
        id, method, path, queryParams, requestBody,
        res.statusCode, responseBody.substring(0, 2000),
        clientIp, userAgent, duration
      ]);
    } catch (err) {
      console.error('API日志写入失败:', err);
    }
  });
  
  next();
}

export default apiLogger;
