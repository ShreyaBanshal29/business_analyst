import mongoose from 'mongoose';
import XLSX from 'xlsx';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Excel Data schema to store processed Excel file data
const excelDataSchema = new mongoose.Schema({
  fileName: {
    type: String,
    required: true,
    unique: true
  },
  filePath: {
    type: String,
    required: true
  },
  sheets: {
    type: Map,
    of: mongoose.Schema.Types.Mixed
  },
  summary: {
    type: mongoose.Schema.Types.Mixed
  },
  lastProcessed: {
    type: Date,
    default: Date.now
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

// Update the updatedAt field before saving
excelDataSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

// Static method to process Excel files
excelDataSchema.statics.processExcelFile = async function(filePath) {
  try {
    const workbook = XLSX.readFile(filePath);
    const sheets = {};
    const summary = {
      totalSheets: workbook.SheetNames.length,
      sheetNames: workbook.SheetNames,
      totalRows: 0,
      totalColumns: 0
    };

    workbook.SheetNames.forEach(sheetName => {
      const worksheet = workbook.Sheets[sheetName];
      const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
      
      // Store raw data and metadata
      sheets[sheetName] = {
        data: jsonData,
        range: worksheet['!ref'],
        rowCount: jsonData.length,
        columnCount: jsonData.length > 0 ? jsonData[0].length : 0
      };
      
      summary.totalRows += jsonData.length;
      summary.totalColumns = Math.max(summary.totalColumns, jsonData.length > 0 ? jsonData[0].length : 0);
    });

    return { sheets, summary };
  } catch (error) {
    console.error('Error processing Excel file:', error);
    throw error;
  }
};

// Static method to load all Excel files from data directory
excelDataSchema.statics.loadAllExcelFiles = async function() {
  const fs = await import('fs');
  const dataDir = path.join(__dirname, '..', 'data');
  
  try {
    const files = fs.readdirSync(dataDir);
    const excelFiles = files.filter(file => 
      file.endsWith('.xlsx') || file.endsWith('.xls')
    );

    const results = [];
    for (const file of excelFiles) {
      const filePath = path.join(dataDir, file);
      const fileName = path.basename(file, path.extname(file));
      
      try {
        // Check if already exists in database
        let excelDoc = await this.findOne({ fileName });
        
        if (!excelDoc) {
          // Process new file
          const { sheets, summary } = await this.processExcelFile(filePath);
          excelDoc = new this({
            fileName,
            filePath,
            sheets,
            summary
          });
          await excelDoc.save();
        } else {
          // Update existing file if it's been modified
          const stats = fs.statSync(filePath);
          if (stats.mtime > excelDoc.lastProcessed) {
            const { sheets, summary } = await this.processExcelFile(filePath);
            excelDoc.sheets = sheets;
            excelDoc.summary = summary;
            excelDoc.lastProcessed = new Date();
            await excelDoc.save();
          }
        }
        
        results.push(excelDoc);
      } catch (error) {
        console.error(`Error processing file ${file}:`, error);
      }
    }
    
    return results;
  } catch (error) {
    console.error('Error loading Excel files:', error);
    throw error;
  }
};

// Method to get formatted data for AI context
excelDataSchema.methods.getFormattedData = function() {
  const formattedData = {
    fileName: this.fileName,
    summary: this.summary,
    sheets: {}
  };

  // Format each sheet data for better AI consumption
  for (const [sheetName, sheetData] of this.sheets) {
    formattedData.sheets[sheetName] = {
      rowCount: sheetData.rowCount,
      columnCount: sheetData.columnCount,
      headers: sheetData.data.length > 0 ? sheetData.data[0] : [],
      sampleData: sheetData.data.slice(1, 6), // First 5 rows of data
      totalRows: sheetData.data.length
    };
  }

  return formattedData;
};

const ExcelData = mongoose.model('ExcelData', excelDataSchema);

export default ExcelData;
