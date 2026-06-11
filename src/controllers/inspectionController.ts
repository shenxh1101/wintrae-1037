import { Request, Response, NextFunction } from 'express';
import { get, all, run } from '../database/connection';
import { success, paginate } from '../utils/response';
import { generateId } from '../utils/common';
import { AppError } from '../middlewares/errorHandler';
import path from 'path';
import fs from 'fs';

export function createInspection(req: Request, res: Response, next: NextFunction) {
  try {
    const { 
      point_id, inspector, inspection_time, weather, 
      water_level, gate_status, overall_status, 
      description, issues_found 
    } = req.body;

    if (!point_id || !inspector || !inspection_time) {
      throw new AppError('监测点ID、巡查人和巡查时间不能为空', 400);
    }

    const point = get<any>('SELECT id, name FROM monitoring_points WHERE id = ?', [point_id]);
    if (!point) {
      throw new AppError('监测点不存在', 404, 404);
    }

    const id = generateId();
    run(`
      INSERT INTO inspection_records 
        (id, point_id, inspector, inspection_time, weather, 
         water_level, gate_status, overall_status, 
         description, issues_found)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      id, point_id, inspector, inspection_time, weather || '',
      water_level || null, gate_status || '', overall_status || 'normal',
      description || '', issues_found || ''
    ]);

    const record = get('SELECT * FROM inspection_records WHERE id = ?', [id]);
    return success(res, record, '创建成功');
  } catch (err) {
    next(err);
  }
}

export function getInspections(req: Request, res: Response, next: NextFunction) {
  try {
    const { 
      point_id, inspector, overall_status, 
      start_time, end_time, page = 1, pageSize = 20 
    } = req.query;

    let sql = `
      SELECT ir.*, mp.name as point_name, mp.code as point_code
      FROM inspection_records ir
      JOIN monitoring_points mp ON ir.point_id = mp.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (point_id) {
      sql += ' AND ir.point_id = ?';
      params.push(point_id);
    }
    if (inspector) {
      sql += ' AND ir.inspector LIKE ?';
      params.push(`%${inspector}%`);
    }
    if (overall_status) {
      sql += ' AND ir.overall_status = ?';
      params.push(overall_status);
    }
    if (start_time) {
      sql += ' AND ir.inspection_time >= ?';
      params.push(start_time);
    }
    if (end_time) {
      sql += ' AND ir.inspection_time <= ?';
      params.push(end_time);
    }

    const countSql = sql.replace('ir.*, mp.name as point_name, mp.code as point_code', 'COUNT(*) as total');
    const totalResult = get<any>(countSql, params);
    const total = totalResult?.total || 0;

    const offset = (Number(page) - 1) * Number(pageSize);
    sql += ' ORDER BY ir.inspection_time DESC LIMIT ? OFFSET ?';
    params.push(Number(pageSize), offset);

    const list = all<any>(sql, params);

    for (const record of list) {
      record.images = all('SELECT * FROM inspection_images WHERE inspection_id = ?', [record.id]);
    }
    
    return paginate(res, list, total);
  } catch (err) {
    next(err);
  }
}

export function getInspection(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    
    const record = get<any>(`
      SELECT ir.*, mp.name as point_name, mp.code as point_code, mp.location
      FROM inspection_records ir
      JOIN monitoring_points mp ON ir.point_id = mp.id
      WHERE ir.id = ?
    `, [id]);

    if (!record) {
      throw new AppError('巡查记录不存在', 404, 404);
    }

    const images = all('SELECT * FROM inspection_images WHERE inspection_id = ?', [id]);

    return success(res, { ...record, images });
  } catch (err) {
    next(err);
  }
}

export function uploadInspectionImage(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { description } = req.body;

    const record = get('SELECT id FROM inspection_records WHERE id = ?', [id]);
    if (!record) {
      throw new AppError('巡查记录不存在', 404, 404);
    }

    if (!req.file) {
      throw new AppError('请上传图片文件', 400);
    }

    const imageId = generateId();
    const imageUrl = `/uploads/inspections/${req.file.filename}`;

    run(`
      INSERT INTO inspection_images (id, inspection_id, image_url, description)
      VALUES (?, ?, ?, ?)
    `, [imageId, id, imageUrl, description || '']);

    const image = get('SELECT * FROM inspection_images WHERE id = ?', [imageId]);
    return success(res, image, '上传成功');
  } catch (err) {
    next(err);
  }
}

export function updateInspection(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const { 
      weather, water_level, gate_status, 
      overall_status, description, issues_found 
    } = req.body;

    const existing = get('SELECT id FROM inspection_records WHERE id = ?', [id]);
    if (!existing) {
      throw new AppError('巡查记录不存在', 404, 404);
    }

    const fields: string[] = [];
    const values: any[] = [];

    const fieldMap: Record<string, any> = {
      weather, water_level, gate_status,
      overall_status, description, issues_found
    };

    for (const [key, value] of Object.entries(fieldMap)) {
      if (value !== undefined) {
        fields.push(`${key} = ?`);
        values.push(value);
      }
    }

    if (fields.length > 0) {
      const sql = `UPDATE inspection_records SET ${fields.join(', ')} WHERE id = ?`;
      values.push(id);
      run(sql, values);
    }

    const record = get('SELECT * FROM inspection_records WHERE id = ?', [id]);
    return success(res, record, '更新成功');
  } catch (err) {
    next(err);
  }
}

export function deleteInspectionImage(req: Request, res: Response, next: NextFunction) {
  try {
    const { image_id } = req.params;

    const image = get<any>('SELECT * FROM inspection_images WHERE id = ?', [image_id]);
    if (!image) {
      throw new AppError('图片不存在', 404, 404);
    }

    const uploadDir = path.resolve(__dirname, '../../uploads/inspections');
    const fileName = path.basename(image.image_url);
    const filePath = path.join(uploadDir, fileName);
    
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    run('DELETE FROM inspection_images WHERE id = ?', [image_id]);
    return success(res, null, '删除成功');
  } catch (err) {
    next(err);
  }
}
