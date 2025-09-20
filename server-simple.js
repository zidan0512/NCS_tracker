const express = require('express');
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

// JSON Database files
const dbDir = path.join(__dirname, 'data');
const casesFile = path.join(dbDir, 'cases.json');
const doctorsFile = path.join(dbDir, 'doctors.json');
const branchesFile = path.join(dbDir, 'branches.json');
const examTypesFile = path.join(dbDir, 'exam_types.json');

// Ensure data directory exists
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir);
}

// Initialize data files if they don't exist
const initializeDataFiles = () => {
    const defaultDoctors = ['Dr. Ahmed Hassan', 'Dr. Sarah Mohamed', 'Dr. Omar Ali'];
    const defaultBranches = ['Main Branch', 'North Branch', 'South Branch'];
    const defaultExamTypes = ['NCS only', 'NCS + EMG', 'EEG', 'Evoked Potentials', 'Sleep Study'];

    if (!fs.existsSync(casesFile)) {
        fs.writeFileSync(casesFile, JSON.stringify([]));
    }
    
    if (!fs.existsSync(doctorsFile)) {
        fs.writeFileSync(doctorsFile, JSON.stringify(defaultDoctors));
    }
    
    if (!fs.existsSync(branchesFile)) {
        fs.writeFileSync(branchesFile, JSON.stringify(defaultBranches));
    }
    
    if (!fs.existsSync(examTypesFile)) {
        fs.writeFileSync(examTypesFile, JSON.stringify(defaultExamTypes));
    }
};

initializeDataFiles();

// Helper functions
const readJsonFile = (filePath) => {
    try {
        const data = fs.readFileSync(filePath, 'utf8');
        return JSON.parse(data);
    } catch (error) {
        console.error(`Error reading ${filePath}:`, error);
        return [];
    }
};

const writeJsonFile = (filePath, data) => {
    try {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
        return true;
    } catch (error) {
        console.error(`Error writing ${filePath}:`, error);
        return false;
    }
};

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
            
            // Add data files
            archive.directory(dbDir, 'data');
            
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
            name: fileName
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

// API Routes

// Cases endpoints
app.get('/api/cases', (req, res) => {
    try {
        let cases = readJsonFile(casesFile);
        const { doctor, branch, examType, fromDate, toDate, search } = req.query;

        if (doctor) {
            cases = cases.filter(c => c.doctor_name === doctor);
        }
        if (branch) {
            cases = cases.filter(c => c.location === branch);
        }
        if (examType) {
            cases = cases.filter(c => c.exam_type === examType);
        }
        if (fromDate) {
            cases = cases.filter(c => c.exam_date >= fromDate);
        }
        if (toDate) {
            cases = cases.filter(c => c.exam_date <= toDate);
        }
        if (search) {
            cases = cases.filter(c => 
                c.patient_id.toLowerCase().includes(search.toLowerCase()) ||
                (c.patient_name && c.patient_name.toLowerCase().includes(search.toLowerCase()))
            );
        }

        // Sort by date
        cases.sort((a, b) => new Date(b.exam_date) - new Date(a.exam_date));
        
        res.json(cases);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/cases/:id', (req, res) => {
    try {
        const cases = readJsonFile(casesFile);
        const case_data = cases.find(c => c.id === parseInt(req.params.id));
        
        if (!case_data) {
            return res.status(404).json({ error: 'Case not found' });
        }
        
        res.json(case_data);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/cases', (req, res) => {
    try {
        const { patient_id, patient_name, exam_date, doctor_name, location, exam_type, notes } = req.body;
        
        if (!patient_id || !exam_date || !doctor_name || !location || !exam_type) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const cases = readJsonFile(casesFile);
        const newId = cases.length > 0 ? Math.max(...cases.map(c => c.id)) + 1 : 1;
        
        const newCase = {
            id: newId,
            patient_id,
            patient_name,
            exam_date,
            doctor_name,
            location,
            exam_type,
            notes,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };
        
        cases.push(newCase);
        writeJsonFile(casesFile, cases);
        
        res.status(201).json(newCase);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/cases/:id', (req, res) => {
    try {
        const { patient_id, patient_name, exam_date, doctor_name, location, exam_type, notes } = req.body;
        
        if (!patient_id || !exam_date || !doctor_name || !location || !exam_type) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const cases = readJsonFile(casesFile);
        const caseIndex = cases.findIndex(c => c.id === parseInt(req.params.id));
        
        if (caseIndex === -1) {
            return res.status(404).json({ error: 'Case not found' });
        }
        
        cases[caseIndex] = {
            ...cases[caseIndex],
            patient_id,
            patient_name,
            exam_date,
            doctor_name,
            location,
            exam_type,
            notes,
            updated_at: new Date().toISOString()
        };
        
        writeJsonFile(casesFile, cases);
        res.json(cases[caseIndex]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/cases/:id', (req, res) => {
    try {
        const cases = readJsonFile(casesFile);
        const caseIndex = cases.findIndex(c => c.id === parseInt(req.params.id));
        
        if (caseIndex === -1) {
            return res.status(404).json({ error: 'Case not found' });
        }
        
        cases.splice(caseIndex, 1);
        writeJsonFile(casesFile, cases);
        
        res.json({ message: 'Case deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Doctors endpoints
app.get('/api/doctors', (req, res) => {
    try {
        const doctors = readJsonFile(doctorsFile);
        res.json(doctors.map((name, index) => ({ id: index + 1, name })));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/doctors', (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ error: 'Doctor name is required' });
        }

        const doctors = readJsonFile(doctorsFile);
        
        if (doctors.includes(name)) {
            return res.status(409).json({ error: 'Doctor already exists' });
        }
        
        doctors.push(name);
        writeJsonFile(doctorsFile, doctors);
        
        res.status(201).json({ id: doctors.length, name });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/doctors/:id', (req, res) => {
    try {
        const doctors = readJsonFile(doctorsFile);
        const index = parseInt(req.params.id) - 1;
        
        if (index < 0 || index >= doctors.length) {
            return res.status(404).json({ error: 'Doctor not found' });
        }
        
        doctors.splice(index, 1);
        writeJsonFile(doctorsFile, doctors);
        
        res.json({ message: 'Doctor deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Branches endpoints
app.get('/api/branches', (req, res) => {
    try {
        const branches = readJsonFile(branchesFile);
        res.json(branches.map((name, index) => ({ id: index + 1, name })));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/branches', (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ error: 'Branch name is required' });
        }

        const branches = readJsonFile(branchesFile);
        
        if (branches.includes(name)) {
            return res.status(409).json({ error: 'Branch already exists' });
        }
        
        branches.push(name);
        writeJsonFile(branchesFile, branches);
        
        res.status(201).json({ id: branches.length, name });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/branches/:id', (req, res) => {
    try {
        const branches = readJsonFile(branchesFile);
        const index = parseInt(req.params.id) - 1;
        
        if (index < 0 || index >= branches.length) {
            return res.status(404).json({ error: 'Branch not found' });
        }
        
        branches.splice(index, 1);
        writeJsonFile(branchesFile, branches);
        
        res.json({ message: 'Branch deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Exam types endpoints
app.get('/api/exam-types', (req, res) => {
    try {
        const examTypes = readJsonFile(examTypesFile);
        res.json(examTypes.map((name, index) => ({ id: index + 1, name })));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/exam-types', (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ error: 'Exam type name is required' });
        }

        const examTypes = readJsonFile(examTypesFile);
        
        if (examTypes.includes(name)) {
            return res.status(409).json({ error: 'Exam type already exists' });
        }
        
        examTypes.push(name);
        writeJsonFile(examTypesFile, examTypes);
        
        res.status(201).json({ id: examTypes.length, name });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/exam-types/:id', (req, res) => {
    try {
        const examTypes = readJsonFile(examTypesFile);
        const index = parseInt(req.params.id) - 1;
        
        if (index < 0 || index >= examTypes.length) {
            return res.status(404).json({ error: 'Exam type not found' });
        }
        
        examTypes.splice(index, 1);
        writeJsonFile(examTypesFile, examTypes);
        
        res.json({ message: 'Exam type deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Dashboard statistics endpoint
app.get('/api/dashboard/stats', (req, res) => {
    try {
        const cases = readJsonFile(casesFile);
        const today = new Date().toISOString().split('T')[0];
        const startOfWeek = new Date();
        startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay());
        const weekStart = startOfWeek.toISOString().split('T')[0];
        
        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        const monthStart = startOfMonth.toISOString().split('T')[0];

        const todayCount = cases.filter(c => c.exam_date === today).length;
        const weekCount = cases.filter(c => c.exam_date >= weekStart).length;
        const monthCount = cases.filter(c => c.exam_date >= monthStart).length;
        const totalCount = cases.length;

        // Cases by exam type
        const examTypeStats = {};
        cases.forEach(c => {
            examTypeStats[c.exam_type] = (examTypeStats[c.exam_type] || 0) + 1;
        });
        const examTypes = Object.entries(examTypeStats).map(([exam_type, count]) => ({ exam_type, count }));

        // Cases by branch
        const branchStats = {};
        cases.forEach(c => {
            branchStats[c.location] = (branchStats[c.location] || 0) + 1;
        });
        const branches = Object.entries(branchStats).map(([location, count]) => ({ location, count }));

        // Cases by doctor
        const doctorStats = {};
        cases.forEach(c => {
            doctorStats[c.doctor_name] = (doctorStats[c.doctor_name] || 0) + 1;
        });
        const doctors = Object.entries(doctorStats).map(([doctor_name, count]) => ({ doctor_name, count }));

        res.json({
            counters: {
                today: todayCount,
                week: weekCount,
                month: monthCount,
                total: totalCount
            },
            charts: {
                examTypes,
                branches,
                doctors
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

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
    process.exit(0);
});

module.exports = app;