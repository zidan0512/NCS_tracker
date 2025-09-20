
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { google } = require('googleapis');
const multer = require('multer');
const archiver = require('archiver');
const cron = require('node-cron');
const fsExtra = require('fs-extra');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Database setup
const dbPath = path.join(__dirname, 'neurophysiology.db');
const db = new sqlite3.Database(dbPath);

// Initialize database tables
db.serialize(() => {
    // Cases table
    db.run(`CREATE TABLE IF NOT EXISTS cases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        patient_id TEXT NOT NULL,
        patient_name TEXT,
        exam_date DATE NOT NULL,
        doctor_name TEXT NOT NULL,
        location TEXT NOT NULL,
        exam_type TEXT NOT NULL,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Doctors table
    db.run(`CREATE TABLE IF NOT EXISTS doctors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Branches table
    db.run(`CREATE TABLE IF NOT EXISTS branches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Exam types table
    db.run(`CREATE TABLE IF NOT EXISTS exam_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Insert default data
    const defaultDoctors = ['Dr. Ahmed Hassan', 'Dr. Sarah Mohamed', 'Dr. Omar Ali'];
    const defaultBranches = ['Main Branch', 'North Branch', 'South Branch'];
    const defaultExamTypes = ['NCS only', 'NCS + EMG', 'EEG', 'Evoked Potentials', 'Sleep Study'];

    defaultDoctors.forEach(doctor => {
        db.run('INSERT OR IGNORE INTO doctors (name) VALUES (?)', [doctor]);
    });

    defaultBranches.forEach(branch => {
        db.run('INSERT OR IGNORE INTO branches (name) VALUES (?)', [branch]);
    });

    defaultExamTypes.forEach(type => {
        db.run('INSERT OR IGNORE INTO exam_types (name) VALUES (?)', [type]);
    });
});

// Helper function for database queries
const runQuery = (query, params = []) => {
    return new Promise((resolve, reject) => {
        db.run(query, params, function(err) {
            if (err) reject(err);
            else resolve({ id: this.lastID, changes: this.changes });
        });
    });
};

const getQuery = (query, params = []) => {
    return new Promise((resolve, reject) => {
        db.get(query, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
};

const allQuery = (query, params = []) => {
    return new Promise((resolve, reject) => {
        db.all(query, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
};

// API Routes

// Cases endpoints
app.get('/api/cases', async (req, res) => {
    try {
        const { doctor, branch, examType, fromDate, toDate, search } = req.query;
        let query = 'SELECT * FROM cases WHERE 1=1';
        let params = [];

        if (doctor) {
            query += ' AND doctor_name = ?';
            params.push(doctor);
        }
        if (branch) {
            query += ' AND location = ?';
            params.push(branch);
        }
        if (examType) {
            query += ' AND exam_type = ?';
            params.push(examType);
        }
        if (fromDate) {
            query += ' AND exam_date >= ?';
            params.push(fromDate);
        }
        if (toDate) {
            query += ' AND exam_date <= ?';
            params.push(toDate);
        }
        if (search) {
            query += ' AND (patient_id LIKE ? OR patient_name LIKE ?)';
            params.push(`%${search}%`, `%${search}%`);
        }

        query += ' ORDER BY exam_date DESC, created_at DESC';

        const cases = await allQuery(query, params);
        res.json(cases);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/cases/:id', async (req, res) => {
    try {
        const case_data = await getQuery('SELECT * FROM cases WHERE id = ?', [req.params.id]);
        if (!case_data) {
            return res.status(404).json({ error: 'Case not found' });
        }
        res.json(case_data);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/cases', async (req, res) => {
    try {
        const { patient_id, patient_name, exam_date, doctor_name, location, exam_type, notes } = req.body;
        
        if (!patient_id || !exam_date || !doctor_name || !location || !exam_type) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const result = await runQuery(
            'INSERT INTO cases (patient_id, patient_name, exam_date, doctor_name, location, exam_type, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [patient_id, patient_name, exam_date, doctor_name, location, exam_type, notes]
        );

        const newCase = await getQuery('SELECT * FROM cases WHERE id = ?', [result.id]);
        res.status(201).json(newCase);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/cases/:id', async (req, res) => {
    try {
        const { patient_id, patient_name, exam_date, doctor_name, location, exam_type, notes } = req.body;
        
        if (!patient_id || !exam_date || !doctor_name || !location || !exam_type) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        await runQuery(
            'UPDATE cases SET patient_id = ?, patient_name = ?, exam_date = ?, doctor_name = ?, location = ?, exam_type = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [patient_id, patient_name, exam_date, doctor_name, location, exam_type, notes, req.params.id]
        );

        const updatedCase = await getQuery('SELECT * FROM cases WHERE id = ?', [req.params.id]);
        if (!updatedCase) {
            return res.status(404).json({ error: 'Case not found' });
        }
        res.json(updatedCase);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/cases/:id', async (req, res) => {
    try {
        const result = await runQuery('DELETE FROM cases WHERE id = ?', [req.params.id]);
        if (result.changes === 0) {
            return res.status(404).json({ error: 'Case not found' });
        }
        res.json({ message: 'Case deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Doctors endpoints
app.get('/api/doctors', async (req, res) => {
    try {
        const doctors = await allQuery('SELECT * FROM doctors ORDER BY name');
        res.json(doctors);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/doctors', async (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ error: 'Doctor name is required' });
        }

        const result = await runQuery('INSERT INTO doctors (name) VALUES (?)', [name]);
        const newDoctor = await getQuery('SELECT * FROM doctors WHERE id = ?', [result.id]);
        res.status(201).json(newDoctor);
    } catch (error) {
        if (error.message.includes('UNIQUE constraint failed')) {
            res.status(409).json({ error: 'Doctor already exists' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

app.delete('/api/doctors/:id', async (req, res) => {
    try {
        const result = await runQuery('DELETE FROM doctors WHERE id = ?', [req.params.id]);
        if (result.changes === 0) {
            return res.status(404).json({ error: 'Doctor not found' });
        }
        res.json({ message: 'Doctor deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Branches endpoints
app.get('/api/branches', async (req, res) => {
    try {
        const branches = await allQuery('SELECT * FROM branches ORDER BY name');
        res.json(branches);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/branches', async (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ error: 'Branch name is required' });
        }

        const result = await runQuery('INSERT INTO branches (name) VALUES (?)', [name]);
        const newBranch = await getQuery('SELECT * FROM branches WHERE id = ?', [result.id]);
        res.status(201).json(newBranch);
    } catch (error) {
        if (error.message.includes('UNIQUE constraint failed')) {
            res.status(409).json({ error: 'Branch already exists' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

app.delete('/api/branches/:id', async (req, res) => {
    try {
        const result = await runQuery('DELETE FROM branches WHERE id = ?', [req.params.id]);
        if (result.changes === 0) {
            return res.status(404).json({ error: 'Branch not found' });
        }
        res.json({ message: 'Branch deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Exam types endpoints
app.get('/api/exam-types', async (req, res) => {
    try {
        const examTypes = await allQuery('SELECT * FROM exam_types ORDER BY name');
        res.json(examTypes);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/exam-types', async (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ error: 'Exam type name is required' });
        }

        const result = await runQuery('INSERT INTO exam_types (name) VALUES (?)', [name]);
        const newExamType = await getQuery('SELECT * FROM exam_types WHERE id = ?', [result.id]);
        res.status(201).json(newExamType);
    } catch (error) {
        if (error.message.includes('UNIQUE constraint failed')) {
            res.status(409).json({ error: 'Exam type already exists' });
        } else {
            res.status(500).json({ error: error.message });
        }
    }
});

app.delete('/api/exam-types/:id', async (req, res) => {
    try {
        const result = await runQuery('DELETE FROM exam_types WHERE id = ?', [req.params.id]);
        if (result.changes === 0) {
            return res.status(404).json({ error: 'Exam type not found' });
        }
        res.json({ message: 'Exam type deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Dashboard statistics endpoint
app.get('/api/dashboard/stats', async (req, res) => {
    try {
        const today = new Date().toISOString().split('T')[0];
        const startOfWeek = new Date();
        startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay());
        const weekStart = startOfWeek.toISOString().split('T')[0];
        
        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        const monthStart = startOfMonth.toISOString().split('T')[0];

        const [todayCount] = await allQuery('SELECT COUNT(*) as count FROM cases WHERE exam_date = ?', [today]);
        const [weekCount] = await allQuery('SELECT COUNT(*) as count FROM cases WHERE exam_date >= ?', [weekStart]);
        const [monthCount] = await allQuery('SELECT COUNT(*) as count FROM cases WHERE exam_date >= ?', [monthStart]);
        const [totalCount] = await allQuery('SELECT COUNT(*) as count FROM cases');

        // Cases by exam type
        const examTypeStats = await allQuery(`
            SELECT exam_type, COUNT(*) as count 
            FROM cases 
            GROUP BY exam_type 
            ORDER BY count DESC
        `);

        // Cases by branch
        const branchStats = await allQuery(`
            SELECT location, COUNT(*) as count 
            FROM cases 
            GROUP BY location 
            ORDER BY count DESC
        `);

        // Cases by doctor
        const doctorStats = await allQuery(`
            SELECT doctor_name, COUNT(*) as count 
            FROM cases 
            GROUP BY doctor_name 
            ORDER BY count DESC
        `);

        res.json({
            counters: {
                today: todayCount.count,
                week: weekCount.count,
                month: monthCount.count,
                total: totalCount.count
            },
            charts: {
                examTypes: examTypeStats,
                branches: branchStats,
                doctors: doctorStats
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Google Drive Configuration
let driveAuth = null;
let drive = null;

// Configure multer for file uploads
const upload = multer({ 
    dest: 'uploads/',
    limits: {
        fileSize: 50 * 1024 * 1024 // 50MB limit
    }
});

// Google Drive API setup
const setupGoogleDrive = (credentials) => {
    try {
        const auth = new google.auth.GoogleAuth({
            credentials: JSON.parse(credentials),
            scopes: ['https://www.googleapis.com/auth/drive.file']
        });
        driveAuth = auth;
        drive = google.drive({ version: 'v3', auth });
        return true;
    } catch (error) {
        console.error('Error setting up Google Drive:', error);
        return false;
    }
};

// Create backup function
const createBackup = async () => {
    try {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupDir = path.join(__dirname, 'backups');
        const backupFile = path.join(backupDir, `backup_${timestamp}.zip`);
        
        // Create backups directory if it doesn't exist
        await fsExtra.ensureDir(backupDir);
        
        // Create zip archive
        const output = fs.createWriteStream(backupFile);
        const archive = archiver('zip', { zlib: { level: 9 } });
        
        return new Promise((resolve, reject) => {
            output.on('close', () => resolve(backupFile));
            archive.on('error', reject);
            
            archive.pipe(output);
            
            // Add database file
            archive.file(path.join(__dirname, 'neurophysiology.db'), { name: 'neurophysiology.db' });
            
            // Add configuration files
            archive.file(path.join(__dirname, 'package.json'), { name: 'package.json' });
            
            // Add public directory
            archive.directory(path.join(__dirname, 'public'), 'public');
            
            archive.finalize();
        });
    } catch (error) {
        console.error('Error creating backup:', error);
        throw error;
    }
};

// Upload to Google Drive
const uploadToGoogleDrive = async (filePath, fileName) => {
    if (!drive) {
        throw new Error('Google Drive not configured');
    }
    
    try {
        const fileMetadata = {
            name: fileName,
            parents: ['1234567890'] // Replace with your folder ID or remove for root
        };
        
        const media = {
            mimeType: 'application/zip',
            body: fs.createReadStream(filePath)
        };
        
        const response = await drive.files.create({
            resource: fileMetadata,
            media: media,
            fields: 'id,name,size,createdTime'
        });
        
        return response.data;
    } catch (error) {
        console.error('Error uploading to Google Drive:', error);
        throw error;
    }
};

// Google Drive API endpoints
app.post('/api/google-drive/setup', (req, res) => {
    try {
        const { credentials } = req.body;
        
        if (!credentials) {
            return res.status(400).json({ error: 'Missing credentials' });
        }
        
        const success = setupGoogleDrive(credentials);
        
        if (success) {
            // Store credentials securely (in production, use proper encryption)
            fs.writeFileSync(path.join(__dirname, 'drive-credentials.json'), credentials);
            res.json({ success: true, message: 'Google Drive configured successfully' });
        } else {
            res.status(500).json({ error: 'Failed to configure Google Drive' });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/backup/create', async (req, res) => {
    try {
        const backupFile = await createBackup();
        const fileName = path.basename(backupFile);
        
        res.json({ 
            success: true, 
            message: 'Backup created successfully',
            file: fileName,
            path: backupFile
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/backup/upload-to-drive', async (req, res) => {
    try {
        const { filePath } = req.body;
        
        if (!filePath || !fs.existsSync(filePath)) {
            return res.status(400).json({ error: 'Invalid file path' });
        }
        
        const fileName = `neurophysiology_backup_${new Date().toISOString().split('T')[0]}.zip`;
        const driveFile = await uploadToGoogleDrive(filePath, fileName);
        
        // Clean up local backup file after successful upload
        fs.unlinkSync(filePath);
        
        res.json({
            success: true,
            message: 'Backup uploaded to Google Drive successfully',
            driveFile
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/backup/full', async (req, res) => {
    try {
        // Create backup
        const backupFile = await createBackup();
        
        if (drive) {
            // Upload to Google Drive if configured
            const fileName = `neurophysiology_backup_${new Date().toISOString().split('T')[0]}.zip`;
            const driveFile = await uploadToGoogleDrive(backupFile, fileName);
            
            // Clean up local file
            fs.unlinkSync(backupFile);
            
            res.json({
                success: true,
                message: 'Backup created and uploaded to Google Drive successfully',
                driveFile
            });
        } else {
            res.json({
                success: true,
                message: 'Backup created locally (Google Drive not configured)',
                file: path.basename(backupFile)
            });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Restore from backup
app.post('/api/backup/restore', upload.single('backupFile'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No backup file provided' });
        }
        
        // Extract and restore backup
        // This is a simplified version - in production, add more validation
        const extractPath = path.join(__dirname, 'restore_temp');
        await fsExtra.ensureDir(extractPath);
        
        // Here you would implement ZIP extraction and database restoration
        // For now, just return success
        res.json({
            success: true,
            message: 'Backup restoration initiated (feature under development)'
        });
        
        // Clean up
        fs.unlinkSync(req.file.path);
        await fsExtra.remove(extractPath);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get Google Drive status
app.get('/api/google-drive/status', (req, res) => {
    res.json({
        configured: !!drive,
        authenticated: !!driveAuth
    });
});

// Auto-backup scheduler (runs daily at 2 AM)
cron.schedule('0 2 * * *', async () => {
    console.log('Running scheduled backup...');
    try {
        const backupFile = await createBackup();
        
        if (drive) {
            const fileName = `neurophysiology_auto_backup_${new Date().toISOString().split('T')[0]}.zip`;
            await uploadToGoogleDrive(backupFile, fileName);
            fs.unlinkSync(backupFile);
            console.log('Scheduled backup uploaded to Google Drive');
        } else {
            console.log('Scheduled backup created locally (Google Drive not configured)');
        }
    } catch (error) {
        console.error('Scheduled backup failed:', error);
    }
});

// Load Google Drive credentials on startup if they exist
const credentialsPath = path.join(__dirname, 'drive-credentials.json');
if (fs.existsSync(credentialsPath)) {
    try {
        const credentials = fs.readFileSync(credentialsPath, 'utf8');
        setupGoogleDrive(credentials);
        console.log('✅ Google Drive credentials loaded');
    } catch (error) {
        console.log('⚠️  Error loading Google Drive credentials:', error.message);
    }
}

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({ 
        status: 'OK', 
        timestamp: new Date().toISOString(),
        googleDrive: {
            configured: !!drive,
            authenticated: !!driveAuth
        }
    });
});

// Serve the main app
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Something went wrong!' });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
});

// Start server
app.listen(PORT, () => {
    console.log(`🚀 Neurophysiology Tracker Server running on port ${PORT}`);
    console.log(`📊 Dashboard: http://localhost:${PORT}`);
    console.log(`🔗 API: http://localhost:${PORT}/api`);
});

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('\n🛑 Shutting down server...');
    db.close((err) => {
        if (err) {
            console.error('Error closing database:', err.message);
        } else {
            console.log('✅ Database connection closed.');
        }
        process.exit(0);
    });
});

module.exports = app;
