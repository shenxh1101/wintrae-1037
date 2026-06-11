import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import {
  createInspection,
  getInspections,
  getInspection,
  uploadInspectionImage,
  updateInspection,
  deleteInspectionImage
} from '../controllers/inspectionController';

const router = Router();

const uploadDir = path.resolve(__dirname, '../../uploads/inspections');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, `inspection-${uniqueSuffix}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    
    if (extname && mimetype) {
      cb(null, true);
    } else {
      cb(new Error('只支持上传图片文件'));
    }
  }
});

router.get('/', getInspections);
router.get('/:id', getInspection);
router.post('/', createInspection);
router.put('/:id', updateInspection);
router.post('/:id/images', upload.single('image'), uploadInspectionImage);
router.delete('/images/:image_id', deleteInspectionImage);

export default router;
