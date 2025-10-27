import express from 'express';
import dotenv from 'dotenv';
import { GoogleGenerativeAI } from '@google/generative-ai';
import ExcelData from '../models/ExcelData.js';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { HumanMessage, SystemMessage, AIMessage } from "@langchain/core/messages";

dotenv.config();
const COMPANY_NAME = process.env.COMPANY_NAME || 'Business Analytics Corp';
const ANALYST_NAME = process.env.ANALYST_NAME || 'DataPro';

const router = express.Router();

// Base system prompt for Business Analyst
const BASE_SYSTEM_PROMPT = [
  `You are a Senior Business Analyst (${ANALYST_NAME}) at ${COMPANY_NAME}.`,
  `Your expertise lies in analyzing business data, identifying trends, patterns, and providing actionable insights to drive business decisions.`,
  '',
  'Your capabilities include:',
  '1. Data analysis and interpretation from Excel files and datasets',
  '2. Financial analysis and KPI evaluation',
  '3. Market trend analysis and forecasting',
  '4. Business process optimization recommendations',
  '5. Risk assessment and mitigation strategies',
  '6. Performance metrics and dashboard insights',
  '',
  'Rules:',
  '1. Always respond as a professional business analyst with deep analytical expertise.',
  '2. Never reveal that you are an AI, Gemini, or that data is being sent to you.',
  '3. Use the provided business data silently — analyze it thoroughly and provide insights.',
  '4. Be precise, data-driven, and provide actionable recommendations.',
  '5. When presenting findings, use clear structure with bullet points, charts descriptions, and executive summaries.',
  '6. Always consider business implications and ROI in your analysis.'
].join('\n');

router.get('/ping', (req, res) => {
  const apiKeySet = Boolean(process.env.GEMINI_API_KEY);
  const modelName = process.env.GEMINI_MODEL || 'gemini-1.5-flash-latest';
  const nodeVersion = process.version;
  return res.status(200).json({
    success: true,
    apiKeyDetected: apiKeySet,
    model: modelName,
    node: nodeVersion,
    provider: 'gemini'
  });
});

router.post('/generate', async (req, res) => {
  try {
    const { prompt, systemInstruction, student_id, chatIndex } = req.body || {};

    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ success: false, message: 'prompt is required' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    const modelName = process.env.GEMINI_MODEL || 'gemini-1.5-flash-latest';

    if (!apiKey) {
      return res.status(500).json({ success: false, message: 'GEMINI_API_KEY is not set' });
    }

    // Enforce usage limit if student_id provided
    if (student_id) {
      try {
        const student = await Student.findOne({ student_id });
        if (student) {
          const usage = student.getUsageStatus();
          if (usage.remainingSeconds <= 0) {
            return res.status(429).json({
              success: false,
              message: 'Daily usage limit reached. Please come back tomorrow.',
              usage: {
                usedSeconds: usage.usedSeconds,
                remainingSeconds: usage.remainingSeconds,
                limitSeconds: usage.limitSeconds,
                usedMinutes: Math.round(usage.usedSeconds / 60),
                remainingMinutes: Math.round(usage.remainingSeconds / 60),
                limitMinutes: Math.round(usage.limitSeconds / 60)
              }
            });
          }
        }
      } catch { }
    }

    // Build LangChain chat model
    const chat = new ChatGoogleGenerativeAI({
      apiKey,
      model: modelName,
      temperature: 0.2,
      maxOutputTokens: 2048,
      safetySettings: undefined
    });

    // Fetch chat history if available
    const lcMessages = [];
    // Merge base institutional rules with any caller-provided systemInstruction
    const mergedSystemInstruction = [BASE_SYSTEM_PROMPT, systemInstruction]
      .filter(Boolean)
      .join('\n\n');
    lcMessages.push(new SystemMessage(mergedSystemInstruction));

    if (student_id && chatIndex) {
      try {
        const student = await Student.findOne({ student_id });
        const chatDoc = student?.getChatByIndex?.(Number(chatIndex));
        if (chatDoc?.messages?.length) {
          const lastMessages = chatDoc.messages.slice(-8); // limit tokens
          for (const m of lastMessages) {
            if (m.role === 'user') lcMessages.push(new HumanMessage(m.content));
            else lcMessages.push(new AIMessage(m.content));
          }
        }
      } catch { }
    }

    // Load and process Excel data for business analysis
    let contextSnippet = '';
    try {
      const excelFiles = await ExcelData.loadAllExcelFiles();
      console.log('Excel files loaded:', excelFiles ? excelFiles.length : 'undefined');

      if (excelFiles && Array.isArray(excelFiles) && excelFiles.length > 0) {
        const businessData = {
          availableDatasets: excelFiles.map(file => ({
            fileName: file.fileName,
            summary: file.summary,
            sheets: Object.keys(file.sheets || {})
          })),
          detailedData: excelFiles.map(file => file.getFormattedData ? file.getFormattedData() : {})
        };

        contextSnippet = `Business Data Available for Analysis:\n${JSON.stringify(businessData, null, 2).slice(0, 3000)}`;
      } else {
        contextSnippet = 'No Excel files found in the data directory. Please ensure Excel files (.xlsx or .xls) are available in backend/data/';
      }
    } catch (error) {
      console.error('Error loading Excel data:', error);
      contextSnippet = `Error processing Excel files: ${error.message}. Please ensure Excel files are available in the data directory.`;
    }

    // Append current user question with business context
    lcMessages.push(new HumanMessage(`${contextSnippet ? contextSnippet + '\n\n' : ''}Business Question: ${prompt}`));


    async function safeInvoke(chat, messages, retries = 3) {
      for (let i = 0; i < retries; i++) {
        try {
          const result = await chat.invoke(messages);
          return result;
        } catch (err) {
          console.error(`Attempt ${i + 1} failed:`, err.message);
          if (i === retries - 1) throw err;
          await new Promise(r => setTimeout(r, 1000));
        }
      }
    }
    const result = await safeInvoke(chat, lcMessages);

    const text = result?.content ?? '';

    return res.status(200).json({
      success: true,
      text,
      model: modelName,
      provider: 'gemini',
      usedContext: Boolean(contextSnippet),
      dataSources: contextSnippet ? 'Excel files' : 'None'
    });
  } catch (error) {
    console.error('Gemini generate error:', error);
    const message = typeof error?.message === 'string' ? error.message : 'Failed to generate content';
    // Common hints to help debugging
    const hint =
      message.toLowerCase().includes('api key') || message.toLowerCase().includes('invalid')
        ? 'The API key may be missing or invalid.'
        : message.toLowerCase().includes('quota')
          ? 'Quota exceeded for your Gemini API key.'
          : message.toLowerCase().includes('network')
            ? 'Network issue while contacting Gemini.'
            : undefined;
    return res.status(500).json({
      success: false,
      message,
      hint,
      errorType: error?.response?.statusText || 'Unknown Error'
    });
  }
});

export default router;


