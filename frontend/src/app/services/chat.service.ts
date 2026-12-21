import { Injectable } from '@angular/core';
import { io, Socket } from 'socket.io-client';

export interface ChatMessage {
  sessionId: string;
  sender: 'user' | 'ai' | 'rep';
  text: string;
  timestamp?: string;
}

@Injectable({ providedIn: 'root' })
export class ChatService {
  private socket: Socket;
  private _sessionId: string | null = null;
  private _isConnected = false;

  constructor() {
    this.socket = io('http://localhost:3000', {
      transports: ['websocket', 'polling'], // Added polling as fallback
    });

    this.setupConnectionListeners();
  }

  // ✅ Connection status getter
  get isConnected(): boolean {
    return this._isConnected;
  }

  // ✅ Expose sessionId for components to use/debug
  get sessionId(): string | null {
    return this._sessionId;
  }

  // ✅ Setup connection event listeners
  private setupConnectionListeners() {
    this.socket.on('connect', () => {
      console.log('✅ Connected to backend server');
      this._isConnected = true;
    });

    this.socket.on('disconnect', () => {
      console.log('❌ Disconnected from backend');
      this._isConnected = false;
    });

    this.socket.on('connect_error', (error) => {
      console.error('🔌 Connection error:', error);
      this._isConnected = false;
    });

    this.socket.on('session_started', (data: { sessionId: string }) => {
      console.log('🎯 Session started:', data.sessionId);
      this._sessionId = data.sessionId;
    });
  }

  // ✅ Generate unique sessionId automatically
  startSession(userId?: string) {
    if (!this._sessionId) {
      this._sessionId = userId || this.generateSessionId();
    }
    console.log('🚀 Starting session:', this._sessionId);
    this.socket.emit('start_session', { userId: this._sessionId });
  }

  // ✅ Send message with better error handling
  sendMessage(sender: 'user' | 'ai' | 'rep', text: string) {
    if (!this._sessionId) {
      this.startSession();
    }

    if (!this._isConnected) {
      console.error('Cannot send message: Not connected to server');
      return;
    }

    console.log('📤 Sending message:', { sender, text, sessionId: this._sessionId });
    
    this.socket.emit('send_message', { 
      sessionId: this._sessionId, 
      sender, 
      text 
    });
  }

  // ✅ Listen for new messages
  onMessage(cb: (msg: ChatMessage) => void) {
    this.socket.off('new_message'); // prevent duplicate listeners
    this.socket.on('new_message', (msg: ChatMessage) => {
      console.log('📥 Received message:', msg);
      cb(msg);
    });
  }

  // ✅ Listen for session start events
  onSessionStarted(cb: (data: { sessionId: string }) => void) {
    this.socket.off('session_started');
    this.socket.on('session_started', cb);
  }

  // ✅ Listen for rep connection
  onRepConnected(cb: (data: any) => void) {
    this.socket.off('rep_connected');
    this.socket.on('rep_connected', cb);
  }

  // ✅ Listen for chat history
  onChatHistory(cb: (messages: ChatMessage[]) => void) {
    this.socket.off('chat_history');
    this.socket.on('chat_history', (messages: ChatMessage[]) => {
      console.log('📋 Chat history received:', messages.length, 'messages');
      cb(messages);
    });
  }

  // ✅ Request chat history
  requestHistory() {
    if (!this._sessionId) {
      console.error('Session not started. Cannot request history.');
      return;
    }
    
    if (!this._isConnected) {
      console.error('Cannot request history: Not connected to server');
      return;
    }

    console.log('📨 Requesting chat history for session:', this._sessionId);
    this.socket.emit('get_history', { sessionId: this._sessionId });
  }

  // ✅ Helper: generate random sessionId
  private generateSessionId(): string {
    return 'sess-' + Math.random().toString(36).substr(2, 9);
  }
}