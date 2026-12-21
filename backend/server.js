import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';

dotenv.config();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: process.env.CLIENT_ORIGIN || "http://localhost:4200",
        methods: ["GET", "POST"]
    }
});

// Enhanced middleware
app.use(cors());
app.use(express.json());
app.use(helmet()); // Adds security headers

// Rate limiting
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // Limit each IP to 100 requests per windowMs
    standardHeaders: true,
    legacyHeaders: false,
    message: "Too many requests, please try again later."
});
app.use('/api/', apiLimiter);

// Store chat sessions
const sessions = new Map();

// Ollama configuration
const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'tinyllama';

// Session cleanup job - remove inactive sessions after 24 hours
const SESSION_TIMEOUT = 24 * 60 * 60 * 1000; // 24 hours
setInterval(() => {
    const now = new Date();
    sessions.forEach((session, id) => {
        const lastActivity = new Date(session.messages[session.messages.length - 1]?.timestamp || session.createdAt);
        if (now - lastActivity > SESSION_TIMEOUT) {
            console.log(`Cleaning up inactive session: ${id}`);
            sessions.delete(id);
        }
    });
}, 60 * 60 * 1000); // Run hourly

// Function to generate AI response using Ollama API
async function generateAIResponse(userMessage, chatHistory) {
    try {
        // Enhanced context building with more sophisticated formatting
        let conversationContext = "";
        const recentMessages = chatHistory.slice(-6); // Get last 6 messages for context

        if (recentMessages.length > 0) {
            conversationContext = recentMessages.map(msg =>
                `<${msg.sender === 'user' ? 'Human' : 'Assistant'}>: ${msg.text}`
            ).join('\n') + '\n';
        }

        // Enhanced prompt with better context guidance
        const prompt = `You are a helpful AI assistant. You provide clear, concise, and accurate information.

${conversationContext}
<Human>: ${userMessage}
<Assistant>:`;

        console.log('🤖 Sending prompt to Ollama...');

        // Add timeout to Ollama API calls
        const response = await axios.post(`${OLLAMA_BASE_URL}/api/generate`, {
            model: OLLAMA_MODEL,
            prompt: prompt,
            stream: false,
            options: {
                temperature: 0.7,
                top_p: 0.9,
                num_predict: 250 // Increased output length
            }
        }, { timeout: 15000 }); // 15-second timeout

        return response.data.response.trim();

    } catch (error) {
        console.error('Ollama API error:', error.message);

        // Enhanced error handling with more detailed responses
        if (error.code === 'ECONNREFUSED') {
            return "I'm currently unable to connect to my AI service. Please make sure Ollama is running.";
        } else if (error.code === 'ETIMEDOUT' || error.message.includes('timeout')) {
            return "The AI service is taking too long to respond. It may be overloaded. Please try a simpler question or try again later.";
        } else if (error.response?.status === 404) {
            return `The AI model '${OLLAMA_MODEL}' couldn't be found. Please check your configuration.`;
        }

        return "I'm having trouble processing your request right now. Please try again.";
    }
}

// Add support for typing indicators
let typingUsers = new Set();

// Socket.io connection handling
io.on('connection', (socket) => {
    console.log('🔗 User connected:', socket.id);

    socket.on('start_session', (data) => {
        const sessionId = data.userId || uuidv4();

        if (!sessions.has(sessionId)) {
            sessions.set(sessionId, {
                messages: [],
                createdAt: new Date(),
                userId: data.userId || sessionId,
                lastActive: new Date()
            });
        } else {
            // Update last active time
            sessions.get(sessionId).lastActive = new Date();
        }

        socket.sessionId = sessionId;
        socket.emit('session_started', { sessionId });
        socket.emit('chat_history', sessions.get(sessionId).messages.slice(-50));
        console.log('🚀 Session started:', sessionId);
    });

    socket.on('get_history', (data) => {
        try {
            const session = sessions.get(data.sessionId);

            if (!session) {
                socket.emit('error', { message: 'Session not found' });
                return;
            }

            // Update last active time
            session.lastActive = new Date();

            // Optional pagination
            const limit = data.limit || 50;
            const offset = data.offset || 0;
            const messages = session.messages.slice(offset, offset + limit);

            socket.emit('chat_history', messages);
        } catch (error) {
            console.error('Error retrieving chat history:', error);
            socket.emit('error', { message: 'Failed to retrieve chat history' });
        }
    });

    // Handle typing indicators
    socket.on('typing', (data) => {
        const { sessionId, isTyping } = data;

        if (isTyping) {
            typingUsers.add(sessionId);
        } else {
            typingUsers.delete(sessionId);
        }

        // Broadcast typing status to all clients except sender
        socket.broadcast.emit('user_typing', {
            sessionId,
            isTyping
        });
    });

    // Handle incoming messages
    socket.on('send_message', async (data) => {
        const { sessionId, sender, text } = data;

        console.log('📨 Received message:', { sessionId, sender });

        if (!sessionId) {
            console.error('No session ID provided');
            socket.emit('error', { message: 'Session ID required' });
            return;
        }

        // Input validation
        if (!text || typeof text !== 'string' || text.trim().length === 0) {
            socket.emit('error', { message: 'Message text is required' });
            return;
        }

        // Store user message
        const userMessage = {
            sessionId,
            sender: 'user',
            text,
            timestamp: new Date().toISOString()
        };

        let session = sessions.get(sessionId);
        if (!session) {
            session = {
                messages: [],
                createdAt: new Date(),
                userId: sessionId,
                lastActive: new Date()
            };
            sessions.set(sessionId, session);
        } else {
            session.lastActive = new Date();
        }

        session.messages.push(userMessage);

        // Remove from typing users when message is sent
        typingUsers.delete(sessionId);
        io.emit('user_typing', { sessionId, isTyping: false });

        // ✅ ONLY broadcast to other clients, not back to the sender
        socket.broadcast.emit('new_message', userMessage);

        // Generate AI response or hand off to a human representative
        if (sender === 'user') {
            const lowerText = text.toLowerCase();
            if (lowerText.includes('human') || lowerText.includes('representative')) {
                session.connectedToRep = true;
                io.emit('rep_connected', {
                    sessionId,
                    repId: 'rep-01',
                    name: 'Support Representative'
                });
                return;
            }

            try {
                // Send "AI is typing" indicator
                io.emit('ai_typing', { sessionId, isTyping: true });

                console.log('🤖 Generating AI response...');
                const aiResponse = await generateAIResponse(text, session.messages);

                // AI finished typing
                io.emit('ai_typing', { sessionId, isTyping: false });

                const aiMessage = {
                    sessionId,
                    sender: 'ai',
                    text: aiResponse,
                    timestamp: new Date().toISOString()
                };

                session.messages.push(aiMessage);

                // Send AI response to ALL clients
                io.emit('new_message', aiMessage);

            } catch (error) {
                console.error('AI response error:', error);

                // AI finished typing (on error)
                io.emit('ai_typing', { sessionId, isTyping: false });

                const errorMessage = {
                    sessionId,
                    sender: 'ai',
                    text: "I'm experiencing technical difficulties. Please try again in a moment.",
                    timestamp: new Date().toISOString()
                };
                socket.emit('new_message', errorMessage);
            }
        }
    });

    socket.on('disconnect', () => {
        console.log('❌ User disconnected:', socket.id);
        // Remove typing indicator if user disconnects
        if (socket.sessionId) {
            typingUsers.delete(socket.sessionId);
            io.emit('user_typing', { sessionId: socket.sessionId, isTyping: false });
        }
    });
});

// Health check endpoint with enhanced metrics
app.get('/health', async (req, res) => {
    try {
        const startTime = process.hrtime();
        const ollamaTest = await axios.get(`${OLLAMA_BASE_URL}/api/tags`, { timeout: 3000 }).catch(() => null);
        const endTime = process.hrtime(startTime);
        const responseTime = endTime[0] * 1000 + endTime[1] / 1000000; // Convert to ms

        res.json({
            status: 'ok',
            ollama: ollamaTest ? 'connected' : 'disconnected',
            ollamaResponseTime: ollamaTest ? `${responseTime.toFixed(2)}ms` : null,
            sessions: {
                active: sessions.size,
                details: Array.from(sessions.keys()).map(id => ({
                    id: id.substring(0, 8) + '...',
                    messages: sessions.get(id).messages.length,
                    lastActive: sessions.get(id).lastActive
                }))
            },
            server: {
                uptime: Math.floor(process.uptime()),
                memory: process.memoryUsage(),
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        res.status(500).json({
            status: 'error',
            error: error.message,
            ollama: 'disconnected',
            sessions: sessions.size,
            timestamp: new Date().toISOString()
        });
    }
});

// Test Ollama connection endpoint
app.get('/test-ollama', async (req, res) => {
    try {
        const response = await axios.post(`${OLLAMA_BASE_URL}/api/generate`, {
            model: OLLAMA_MODEL,
            prompt: "Hello, are you working?",
            stream: false
        });

        res.json({
            success: true,
            response: response.data.response,
            model: OLLAMA_MODEL
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message,
            suggestion: "Make sure Ollama is running: run 'ollama serve' in terminal"
        });
    }
});

// Test Ollama connection with a specific question
app.get('/test-ollama-specific', async (req, res) => {
    try {
        const testQuestion = "What is the capital of India?";
        const response = await axios.post(`${OLLAMA_BASE_URL}/api/generate`, {
            model: OLLAMA_MODEL,
            prompt: `Answer this question: ${testQuestion}`,
            stream: false,
            options: {
                temperature: 0.7
            }
        });

        res.json({
            success: true,
            question: testQuestion,
            response: response.data.response,
            model: OLLAMA_MODEL
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message,
            details: error.response?.data
        });
    }
});

// Add endpoint to get available models
app.get('/available-models', async (req, res) => {
    try {
        const response = await axios.get(`${OLLAMA_BASE_URL}/api/tags`, { timeout: 5000 });
        res.json({
            success: true,
            models: response.data.models.map(model => model.name)
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message,
            suggestion: "Make sure Ollama is running: run 'ollama serve' in terminal"
        });
    }
});

// Graceful shutdown handling
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

function shutdown() {
    console.log('🛑 Shutting down server...');
    server.close(() => {
        console.log('✅ Server closed');
        process.exit(0);
    });

    // Force shutdown after 10s if server doesn't close gracefully
    setTimeout(() => {
        console.error('⚠️ Could not close server gracefully, forcing shutdown');
        process.exit(1);
    }, 10000);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(` Server running on port ${PORT}`);
    console.log(` Health check: http://localhost:${PORT}/health`);
    console.log(` Ollama test: http://localhost:${PORT}/test-ollama`);
    console.log(` Available models: http://localhost:${PORT}/available-models`);
    console.log(` Socket.io ready for connections`);
});

