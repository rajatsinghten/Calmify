import { useState, useEffect, useRef } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useNavigate } from "react-router-dom";
import { ApiError, apiService } from "../services/api";
import { Layout } from "@/components/Layout";
import { ChatHistorySkeleton } from "@/components/LoadingSkeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { ChatHeader } from "@/components/ChatHeader";
import { ChatInput } from "@/components/ChatInput";
import { 
  Send, 
  User, 
  AlertTriangle, 
  Trash2, 
  RefreshCw, 
  MessageCircle, 
  Clock,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Calendar,
  Archive,
  CheckCircle
} from "lucide-react";
import { format, formatDistance } from "date-fns";

interface KnowledgeSource {
  documentId: string;
  tenantId?: string;
  title: string;
  source: string;
}

function sourceHref(source: string) {
  try {
    const url = new URL(source);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // Older source records may use a plain-text publisher label.
  }
  return undefined;
}

interface Message {
  id: string;
  text: string;
  isBot: boolean;
  timestamp: Date;
  citations?: KnowledgeSource[];
  crisisDetected?: boolean;
  crisisInfo?: {
    severity: string;
    confidence: number;
    redirectToCounselor: boolean;
  };
}

interface ChatSession {
  _id: string;
  title: string;
  lastMessageAt: Date;
  messageCount: number;
  crisisDetected?: boolean;
  createdAt: Date;
}

const desktopChatLayout = '(min-width: 768px)';

function SarahAvatar() {
  return (
    <span className="block h-full w-full overflow-hidden rounded-full">
      <img src="/dr-sarah.jpg" alt="" className="h-full w-full scale-110 object-cover" />
    </span>
  );
}

export default function ChatbotPage() {
  const { user } = useAuth();
  return <ChatbotScopes key={user?._id ?? 'guest'} />;
}

function ChatbotScopes() {
  const { isAuthenticated } = useAuth();
  const [tenants, setTenants] = useState<string[]>([]);
  const [tenantId, setTenantId] = useState('global');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!isAuthenticated) return;
    let canceled = false;
    apiService.getKnowledgeMemberships().then(({ memberships }) => {
      if (!canceled) setTenants(memberships.map(({ tenantId }) => tenantId));
    }).catch(() => {
      if (!canceled) setNotice('Knowledge spaces could not be loaded.');
    });
    return () => { canceled = true; };
  }, [isAuthenticated]);

  return <ScopedChat key={tenantId} tenantId={tenantId} tenants={tenants} notice={notice}
    onScopeChange={(nextTenant) => { setNotice(''); setTenantId(nextTenant); }}
    onAccessLost={() => {
      setTenants(current => current.filter(tenant => tenant !== tenantId));
      setTenantId('global');
      setNotice('Access to this knowledge space ended. Shared knowledge is now selected.');
    }} />;
}

function ScopedChat({ tenantId, tenants, notice, onScopeChange, onAccessLost }: {
  tenantId: string;
  tenants: string[];
  notice: string;
  onScopeChange: (tenantId: string) => void;
  onAccessLost: () => void;
}) {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputMessage, setInputMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [crisisDetected, setCrisisDetected] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(() => window.matchMedia(desktopChatLayout).matches);
  const [currentSessionId, setCurrentSessionId] = useState<string>("current");
  const [pastSessions, setPastSessions] = useState<ChatSession[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [activeChat, setActiveChat] = useState<any>(null);
  const [loadingActiveChat, setLoadingActiveChat] = useState(false);
  const [crisisEscalated, setCrisisEscalated] = useState(false);
  const [bookedCounselorMessageIds, setBookedCounselorMessageIds] = useState<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const historyToggle = useRef<HTMLButtonElement>(null);
  const mobileHistoryClose = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function handleScopeError(error: unknown) {
    if (tenantId === 'global' || !(error instanceof ApiError) || error.code !== 'KNOWLEDGE_TENANT_ACCESS_DENIED') return false;
    if (mounted.current) onAccessLost();
    return true;
  }

  useEffect(() => {
    if (historyOpen && !window.matchMedia(desktopChatLayout).matches) {
      mobileHistoryClose.current?.focus();
    }
  }, [historyOpen]);

  const closeHistory = () => {
    setHistoryOpen(false);
    historyToggle.current?.focus();
  };

  const closeHistoryOnMobile = () => {
    if (!window.matchMedia(desktopChatLayout).matches) closeHistory();
  };



  useEffect(() => {
    if (isAuthenticated) {
      loadChatHistory();
      loadActiveChat();
    }
  }, [isAuthenticated]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const loadChatHistory = async () => {
    try {
      setLoadingHistory(true);
      const response = await apiService.getChatHistory(20, tenantId);
      
      
      if (response.success && response.data) {
        setPastSessions(response.data);
      } else {
        console.warn('No chat history data received:', response);
        setPastSessions([]);
      }
    } catch (error) {
      if (handleScopeError(error)) return;
      console.error('Failed to load chat history:', error);
      setPastSessions([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const loadActiveChat = async () => {
    try {
      setLoadingActiveChat(true);
      const response = await apiService.getActiveChat(tenantId);
      
      
      if (response.success && response.data) {
        setActiveChat(response.data);
        setConversationId(response.data._id);
        
        // Load messages from active chat
        if (response.data.messages && response.data.messages.length > 0) {
          const convertedMessages: Message[] = response.data.messages.map((msg: any, index: number) => ({
            id: `${msg.role}-${index}`,
            text: msg.content,
            isBot: msg.role === 'assistant',
            timestamp: new Date(msg.timestamp),
            citations: msg.citations,
            crisisDetected: msg.crisisDetected || false
          }));
          setMessages(convertedMessages);
          setCrisisDetected(response.data.crisisDetected || false);
        } else {
          initializeChat();
        }
      } else {
        setActiveChat(null);
        setConversationId(null);
        setCrisisDetected(false);
        console.log('No active chat found, initializing new one');
        initializeChat();
      }
    } catch (error) {
      if (handleScopeError(error)) return;
      console.error('Failed to load active chat:', error);
      initializeChat();
    } finally {
      setLoadingActiveChat(false);
    }
  };

  const initializeChat = () => {
    // Add welcome message
    const welcomeMessage: Message = {
      id: 'welcome',
      text: `Hello${user?.profile?.preferredName ? ` ${user.profile.preferredName}` : ''}! I’m Dr. Sarah, Calmify’s AI assistant. I can listen, help you reflect, or guide you through a grounding exercise. What would you like to talk about today?`,
      isBot: true,
      timestamp: new Date()
    };
    setMessages([welcomeMessage]);
  };

  const sendMessage = async () => {
    if (!inputMessage.trim() || isTyping || loading || loadingActiveChat || currentSessionId !== 'current') return;

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      text: inputMessage.trim(),
      isBot: false,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    const messageText = inputMessage.trim();
    setInputMessage("");
    setIsTyping(true);

    try {
      const response = await apiService.sendChatMessage(messageText, conversationId ?? undefined, tenantId);

      if (response.success) {
        // Update conversation ID if this is the first message
        if (!conversationId && response.data.conversationId) {
          setConversationId(response.data.conversationId);
          // Keep currentSessionId as "current" for active sessions
          // Update active chat info
          setActiveChat({
            _id: response.data.conversationId,
            title: response.data.title || 'New Chat'
          });
        }

        // Check for crisis detection
        if (response.data.crisisDetected) {
          setCrisisDetected(true);
        }

        const botMessage: Message = {
          id: `bot-${Date.now()}`,
          text: response.data.response,
          isBot: true,
          timestamp: new Date(),
          citations: response.data.citations,
          crisisDetected: response.data.crisisDetected,
          crisisInfo: response.data.crisisInfo
        };

        setMessages(prev => [...prev, botMessage]);
      } else {
        throw new Error(response.error || 'Failed to get response');
      }

    } catch (error) {
      if (handleScopeError(error)) return;
      console.error('Failed to send message:', error);
      
      const errorMessage: Message = {
        id: `error-${Date.now()}`,
        text: "I'm sorry, I'm having trouble connecting right now. Please try again in a moment. If this continues, please consider reaching out to a crisis helpline if you need immediate support.",
        isBot: true,
        timestamp: new Date()
      };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleBookCounselor = (crisisInfo: any, messageId: string) => {
    setBookedCounselorMessageIds(prev => new Set([...prev, messageId]));
    
    // Redirect to the external counselor request URL
    window.location.href = 'http://localhost:8080/counselor/request';
  };

  const clearChat = () => {
    setMessages([]);
    setConversationId(null);
    setCrisisDetected(false);
    setCrisisEscalated(false);
    setCurrentSessionId("current");
    setActiveChat(null);
    setBookedCounselorMessageIds(new Set());
    initializeChat();
  };

  const startNewChat = async () => {
    try {
      setLoading(true);
      console.log('Starting new chat...'); // Debug log
      
      // First close current active chat if it exists
      if (activeChat && activeChat._id) {
        await closeSession();
      }
      
      // Clear current session and initialize new one
      clearChat();
      setActiveChat(null);
      console.log('New chat started successfully'); // Debug log
    } catch (error) {
      console.error('Failed to start new chat:', error);
      // Fallback to just clearing current chat
      clearChat();
    } finally {
      setLoading(false);
    }
  };

  const closeSession = async () => {
    try {
      if (!activeChat || !activeChat._id) {
        console.log('No active chat to close');
        return;
      }

      setLoading(true);
      console.log('Closing session:', activeChat._id); // Debug log
      
      const response = await apiService.closeChat(activeChat._id, tenantId);
      
      if (response.success) {
        // Reload chat history to include the now-closed chat
        await loadChatHistory();
        
        // Clear current session
        clearChat();
        setActiveChat(null);
        console.log('Session closed successfully'); // Debug log
      } else {
        console.warn('Failed to close session:', response);
      }
    } catch (error) {
      if (handleScopeError(error)) return;
      console.error('Failed to close session:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadPastSession = async (sessionId: string) => {
    try {
      setLoading(true);
      setCurrentSessionId(sessionId);
      
      const response = await apiService.getChat(sessionId, tenantId);
      
      if (response.success && response.data) {
        const chatData = response.data;
        
        // Convert API messages to UI format
        const convertedMessages: Message[] = chatData.messages.map((msg: any, index: number) => ({
          id: `${msg.role}-${index}`,
          text: msg.content,
          isBot: msg.role === 'assistant',
          timestamp: new Date(msg.timestamp),
          citations: msg.citations,
          crisisDetected: msg.crisisDetected || false
        }));
        
        setMessages(convertedMessages);
        setCrisisDetected(chatData.crisisDetected || false);
        setConversationId(sessionId);
      }
    } catch (error) {
      if (handleScopeError(error)) return;
      console.error('Failed to load past session:', error);
      // Fallback to current session
      setCurrentSessionId("current");
      initializeChat();
    } finally {
      setLoading(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <Layout>
      <div className="relative isolate flex h-[calc(100dvh-4rem)] bg-gradient-to-br from-primary/5 to-background"
        onKeyDown={(event) => {
          if (event.key === "Escape" && historyOpen) closeHistory();
        }}>
        {historyOpen && (
          <button type="button" aria-label="Dismiss chat history" tabIndex={-1} onClick={closeHistory}
            className="absolute inset-0 z-10 bg-background/70 md:hidden" />
        )}

        <aside id="chat-history" aria-labelledby="chat-history-title" hidden={!historyOpen}
          className={`${historyOpen ? 'flex' : 'hidden'} absolute inset-y-0 left-0 z-20 w-[min(20rem,calc(100%-3rem))] shrink-0 flex-col border-r border-primary/20 bg-card md:static md:z-auto md:w-72 lg:w-80`}>
          <div className="shrink-0 border-b border-primary/20 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="chat-history-title" className="font-semibold text-foreground">Chat History</h2>
              <Button ref={mobileHistoryClose} type="button" variant="ghost" size="icon" onClick={closeHistory}
                aria-label="Close chat history" className="rounded-full md:hidden">
                <PanelLeftClose aria-hidden="true" />
              </Button>
            </div>
            <Button
              onClick={() => {
                closeHistoryOnMobile();
                void startNewChat();
              }}
              className="w-full bg-primary hover:bg-primary/90 text-primary-foreground"
              disabled={loading}
            >
              {loading ? (
                <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Plus className="h-4 w-4 mr-2" />
              )}
              New Chat
            </Button>
          </div>

          {/* Past Sessions List - Scrollable */}
          <div className="flex-1 overflow-hidden">
            <ScrollArea className="h-full">
              <div className="p-2 space-y-2">
                {/* Current Session */}
                {(activeChat || currentSessionId === "current") && (
                  <Card 
                    className={`p-3 cursor-pointer transition-colors hover:bg-accent/50 ${
                      currentSessionId === "current" ? "bg-primary/10 border-primary/20" : ""
                    }`}
                    onClick={() => {
                      closeHistoryOnMobile();
                      setCurrentSessionId("current");
                      void loadActiveChat();
                    }}
                  >
                    <div className="flex items-start gap-2">
                      <MessageCircle className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <h3 className="font-medium text-sm text-foreground truncate">
                          {activeChat?.title || "Current Session"}
                        </h3>
                        <p className="text-xs text-muted-foreground mt-1">
                          {activeChat ? "Active conversation" : "Start new conversation"}
                        </p>
                        <div className="flex items-center gap-2 mt-2">
                          <Badge variant="secondary" className="text-xs">
                            {messages.length} messages
                          </Badge>
                          {crisisDetected && (
                            <Badge variant="destructive" className="text-xs">
                              Crisis
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </Card>
                )}

                <Separator className="my-2" />
                <p className="text-xs text-muted-foreground px-2 mb-2">Previous Sessions</p>

                {/* Past Sessions */}
                {loadingHistory ? (
                  <ChatHistorySkeleton count={4} />
                ) : pastSessions.length === 0 ? (
                  <div className="p-4 text-center">
                    <MessageCircle className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                    <p className="text-xs text-muted-foreground">No previous sessions</p>
                    <p className="text-xs text-muted-foreground">Start chatting to create history</p>
                  </div>
                ) : pastSessions.map((session) => (
                  <Card 
                    key={session._id}
                    className={`p-3 cursor-pointer transition-colors hover:bg-accent/50 ${
                      currentSessionId === session._id ? "bg-primary/10 border-primary/20" : ""
                    }`}
                    onClick={() => {
                      closeHistoryOnMobile();
                      void loadPastSession(session._id);
                    }}
                  >
                    <div className="flex items-start gap-2">
                      <MessageCircle className="h-4 w-4 text-muted-foreground mt-0.5 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <h3 className="font-medium text-sm text-foreground truncate">
                          {session.title}
                        </h3>
                        <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                          Last activity: {formatDistance(new Date(session.lastMessageAt), new Date(), { addSuffix: true })}
                        </p>
                        <div className="flex items-center gap-2 mt-2">
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Clock className="h-3 w-3" />
                            {formatDistance(new Date(session.createdAt), new Date(), { addSuffix: true })}
                          </div>
                          <Badge variant="secondary" className="text-xs">
                            {session.messageCount}
                          </Badge>
                          {session.crisisDetected && (
                            <Badge variant="destructive" className="text-xs">
                              Crisis
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </ScrollArea>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <ChatHeader
            title="Dr. Sarah"
            subtitle="AI Assistant"
            icon={<SarahAvatar />}
            leading={
              <Button ref={historyToggle} type="button" variant="ghost" size="icon"
                className="shrink-0 rounded-full"
                aria-label={historyOpen ? "Hide chat history" : "Show chat history"}
                aria-expanded={historyOpen} aria-controls="chat-history"
                onClick={historyOpen ? closeHistory : () => setHistoryOpen(true)}>
                <PanelLeft aria-hidden="true" />
              </Button>
            }
            badges={[
              ...(loadingActiveChat ? [{ text: "Loading conversation…", variant: "secondary" as const }] : []),
              ...(currentSessionId !== "current" ? [{ text: "Past Session", variant: "outline" as const }] : []),
              ...(crisisDetected ? [{ text: "Crisis", variant: "destructive" as const }] : [])
            ]}
            actions={
              activeChat && currentSessionId === "current" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={closeSession}
                  disabled={loading || !activeChat._id}
                  className="text-amber-400 border-amber-500/30 bg-card hover:bg-amber-500/20 hover:text-amber-300 hover:border-amber-400/50 transition-colors shadow-sm"
                >
                  {loading ? (
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Archive className="h-4 w-4 mr-2" />
                  )}
                  Close Session
                </Button>
              ) : undefined
            }
          />

          {(tenants.length > 0 || notice) && (
            <div className="shrink-0 space-y-2 border-b border-border bg-card/70 px-4 py-2 text-sm">
              {tenants.length > 0 && (
                <label className="flex min-w-0 flex-wrap items-center gap-2 text-muted-foreground">
                  Knowledge space
                  <select className="max-w-full rounded-xl border border-border bg-card px-3 py-1.5 text-foreground focus-visible:outline-primary"
                    value={tenantId} onChange={event => onScopeChange(event.target.value)}>
                    <option value="global">Shared knowledge</option>
                    {tenants.map(tenant => <option key={tenant} value={tenant}>{tenant}</option>)}
                  </select>
                </label>
              )}
              {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
            </div>
          )}

          {/* Crisis Alert */}
          {crisisDetected && (
            <div className="bg-destructive/10 border border-destructive/20 p-4 mx-4 mt-4 rounded-2xl flex-shrink-0">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-5 w-5 text-destructive mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-destructive">Crisis Support Resources</p>
                  <p className="text-sm text-destructive/80">
                    If you're in immediate danger, please call 112. For crisis support: Tele-MANAS Helpline at 1800-891-4416, or KIRAN Helpline at 1800-599-0019.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Crisis Escalation Alert */}
          {crisisEscalated && (
            <div className="bg-orange-50 border border-orange-200 p-4 mx-4 mt-2 rounded-2xl flex-shrink-0">
              <div className="flex items-start gap-2">
                <MessageCircle className="h-5 w-5 text-orange-600 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-orange-800">Crisis support available</p>
                  <p className="text-sm text-orange-700 mt-1">
                    You can request counselor support or use the crisis resources below.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Messages - Scrollable */}
          <div className="flex-1 overflow-hidden">
            <ScrollArea className="h-full">
              <div className="p-4 space-y-4 bg-gradient-to-b from-primary/5 to-transparent min-h-full">
                {messages.map((message) => (
                  <div key={message.id} className={`flex ${message.isBot ? 'justify-start' : 'justify-end'}`}>
                    <div className={`flex gap-3 max-w-[80%] ${message.isBot ? 'flex-row' : 'flex-row-reverse'}`}>
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                        message.isBot ? 'bg-primary/15 border border-primary/20' : 'bg-secondary/15 border border-secondary/25'
                      }`}>
                        {message.isBot ? (
                          <SarahAvatar />
                        ) : (
                          <User className="h-4 w-4 text-secondary" strokeWidth={1.5} />
                        )}
                      </div>
                      <Card className={`p-3 ${
                        message.isBot 
                          ? 'bg-card/90 backdrop-blur-sm border border-border shadow-sm text-foreground' 
                          : 'bg-primary text-primary-foreground border border-primary shadow-sm'
                      } ${message.crisisDetected ? 'border-destructive/40 bg-destructive/15' : ''}`}>
                        <p className="text-sm whitespace-pre-wrap">{message.text}</p>
                        {message.isBot && Boolean(message.citations?.length) && (
                          <details className="mt-3 border-t border-border pt-2 text-xs">
                            <summary className="cursor-pointer rounded-sm font-medium text-muted-foreground">
                              Reference sources
                            </summary>
                            <ul className="mt-2 space-y-1">
                              {message.citations?.map((citation) => {
                                const href = sourceHref(citation.source);
                                return (
                                  <li key={`${citation.tenantId ?? 'global'}/${citation.documentId}`} className="break-words">
                                    {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{citation.title}</a> : citation.title}
                                  </li>
                                );
                              })}
                            </ul>
                          </details>
                        )}
                        
                        {/* Crisis Counselor Booking Button */}
                        {message.crisisDetected && message.crisisInfo?.redirectToCounselor && (
                          <div className="mt-3 pt-3 border-t border-red-200 bg-red-50 rounded-b-lg -mx-3 -mb-3 px-3 pb-3">
                            <div className="flex items-center gap-2 mb-2">
                              <AlertTriangle className="h-4 w-4 text-red-600" />
                              <p className="text-xs text-red-700 font-semibold">Crisis Support Available</p>
                            </div>
                            {bookedCounselorMessageIds.has(message.id) ? (
                              <Button 
                                disabled
                                className="w-full bg-green-600 text-white shadow-sm cursor-default"
                                size="sm"
                              >
                                <CheckCircle className="h-4 w-4 mr-2" />
                                Counselor Request Submitted
                              </Button>
                            ) : (
                              <Button 
                                onClick={() => handleBookCounselor(message.crisisInfo, message.id)}
                                className="w-full bg-red-600 hover:bg-red-700 text-white shadow-sm animate-pulse hover:animate-none"
                                size="sm"
                              >
                                <MessageCircle className="h-4 w-4 mr-2" />
                                Book Emergency Counselor Session
                              </Button>
                            )}
                            <p className="text-xs text-red-600 mt-1 text-center">
                              Confidence: {message.crisisInfo.confidence}% • Professional help available now
                            </p>
                          </div>
                        )}
                        
                        <p className={`text-xs mt-1 ${
                          message.isBot ? 'text-muted-foreground' : 'text-primary-foreground/70'
                        }`}>
                          {formatTime(message.timestamp)}
                        </p>
                      </Card>
                    </div>
                  </div>
                ))}
                
                {/* Typing indicator */}
                {isTyping && (
                  <div className="flex justify-start">
                    <div className="flex gap-3 max-w-[80%]">
                      <div className="w-8 h-8 rounded-full bg-primary/15 border border-primary/20 flex items-center justify-center flex-shrink-0">
                        <SarahAvatar />
                      </div>
                      <Card className="p-3 bg-card/90 backdrop-blur-sm border border-border shadow-sm">
                        <div className="flex space-x-1">
                          <div className="w-2 h-2 bg-primary/60 rounded-full animate-bounce"></div>
                          <div className="w-2 h-2 bg-primary/60 rounded-full animate-bounce" style={{ animationDelay: '0.1s' }}></div>
                          <div className="w-2 h-2 bg-primary/60 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></div>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">Dr. Sarah is typing...</p>
                      </Card>
                    </div>
                  </div>
                )}
                
                <div ref={messagesEndRef} />
              </div>
            </ScrollArea>
          </div>

          {/* Input */}
          <ChatInput
            value={inputMessage}
            onChange={setInputMessage}
            onSend={sendMessage}
            onKeyPress={handleKeyPress}
            placeholder={currentSessionId === "current" ? "Share what's on your mind..." : "This is a past session (read-only)"}
            disabled={isTyping || loading || currentSessionId !== "current" || loadingActiveChat}
            isLoading={isTyping}
          
          />
        </div>
      </div>
    </Layout>
  );
}
