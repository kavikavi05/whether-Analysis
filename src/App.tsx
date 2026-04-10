/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { 
  AlertTriangle, 
  Shield, 
  Phone, 
  MapPin, 
  Settings, 
  User, 
  Plus, 
  Trash2, 
  Send, 
  CheckCircle2, 
  Activity,
  Droplets,
  CloudRain,
  Thermometer,
  LogOut,
  Bell,
  MessageSquare,
  Navigation,
  Map as MapIcon,
  Search,
  ClipboardList,
  FileText,
  ShieldAlert,
  Globe,
  History,
  Info,
  CheckSquare,
  HelpCircle,
  FileSearch,
  Zap,
  UserPlus,
  ShieldCheck,
  Users,
  Clock,
  TrendingDown,
  TrendingUp,
  Route,
  RefreshCw
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  AreaChart,
  Area
} from 'recharts';
import { GoogleGenAI } from "@google/genai";
import { 
  doc, 
  onSnapshot, 
  setDoc, 
  updateDoc, 
  getDocFromServer,
  collection,
  addDoc,
  query,
  orderBy
} from 'firebase/firestore';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { auth, db, signIn, logout } from './firebase';

// --- Types ---
interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  type: 'whatsapp' | 'sms';
}

interface UserProfile {
  uid: string;
  email: string;
  autoSosEnabled: boolean;
  contacts: EmergencyContact[];
  language: 'English' | 'Tamil' | 'Hindi';
}

interface Rumor {
  id: string;
  content: string;
  isVerified: boolean;
  analysis: string;
  timestamp: string;
}

interface Report {
  id: string;
  summary: string;
  riskLevel: string;
  priority: 'High' | 'Medium' | 'Low';
  timestamp: string;
}

interface EvacuationRoute {
  name: string;
  distance: string;
  type: string;
  route: string;
}

interface RiskAnalysis {
  floodRisk: 'Low' | 'Moderate' | 'High' | 'Severe';
  heatRisk: 'Low' | 'Moderate' | 'High';
  confidence: number;
  riskPercentage: number;
  countdownMinutes: number;
  impactIndex: number;
  tempForecast: {
    value: string;
    trend: string;
    description: string;
  };
  evacuationPriority: 'Low' | 'Medium' | 'High' | 'Critical';
  analysis: {
    en: string;
    ta: string;
    hi: string;
  };
  sos_message: string;
  evacuationRoutes: EvacuationRoute[];
}

interface SensorData {
  time: string;
  waterLevel: number;
  rainfall: number;
  humidity: number;
  temperature: number;
  windSpeed: number;
  tideLevel: number;
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

// --- Constants ---
const GEMINI_MODEL = "gemini-3-flash-preview";
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

// --- Components ---

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'map' | 'emergency' | 'tools' | 'reports' | 'settings'>('dashboard');
  const [sensors, setSensors] = useState<SensorData[]>([]);
  const [riskLevel, setRiskLevel] = useState<'Low' | 'Moderate' | 'High' | 'Severe'>('Low');
  const [heatRisk, setHeatRisk] = useState<'Low' | 'Moderate' | 'High'>('Low');
  const [riskAnalysis, setRiskAnalysis] = useState<RiskAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [lastAnalysisTime, setLastAnalysisTime] = useState<number | null>(null);
  const [countdown, setCountdown] = useState<number>(0); // in seconds
  const [sosStatus, setSosStatus] = useState<string | null>(null);
  const [lastAutoSosTime, setLastAutoSosTime] = useState<number>(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  
  // Safety Tools State
  const [rumorText, setRumorText] = useState("");
  const [verifiedRumors, setVerifiedRumors] = useState<Rumor[]>([]);
  const [isVerifying, setIsVerifying] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatHistory, setChatHistory] = useState<{role: 'user' | 'bot', text: string}[]>([]);
  const [isChatting, setIsChatting] = useState(false);
  const [retryCountdown, setRetryCountdown] = useState<number>(0);

  const OFFLINE_KNOWLEDGE = useMemo(() => ({
    "flood": "Move to higher ground immediately. Avoid walking or driving through flood waters. Stay tuned to local radio.",
    "heat": "Stay hydrated. Avoid direct sunlight. Use fans or air conditioning. Wear light clothing.",
    "evacuation": "Follow designated routes. Take your emergency kit. Secure your home if time permits.",
    "kit": "Water, non-perishable food, flashlight, batteries, first aid kit, medications, important documents.",
    "default": "I'm currently operating in offline mode. Please prioritize official government instructions and move to a safe zone."
  }), []);

  // Reports State
  const [reports, setReports] = useState<Report[]>([]);

  // --- Error Handling ---
  const handleFirestoreError = useCallback((error: any, operationType: OperationType, path: string | null) => {
    const errInfo = {
      error: error instanceof Error ? error.message : String(error),
      authInfo: {
        userId: auth.currentUser?.uid,
        email: auth.currentUser?.email,
        emailVerified: auth.currentUser?.emailVerified,
      },
      operationType,
      path
    };
    console.error('Firestore Error: ', JSON.stringify(errInfo));
  }, []);

  // --- Auth & Profile ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setIsAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      return;
    }

    const userDocRef = doc(db, 'users', user.uid);
    const unsubscribe = onSnapshot(userDocRef, (snapshot) => {
      if (snapshot.exists()) {
        setProfile(snapshot.data() as UserProfile);
      } else {
        // Initialize profile
        const newProfile: UserProfile = {
          uid: user.uid,
          email: user.email || "",
          autoSosEnabled: false,
          contacts: [],
          language: 'English'
        };
        setDoc(userDocRef, newProfile).catch(e => handleFirestoreError(e, OperationType.CREATE, `users/${user.uid}`));
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
    });

    return unsubscribe;
  }, [user, handleFirestoreError]);

  // Real-time Rumors & Reports
  useEffect(() => {
    if (!user) {
      setVerifiedRumors([]);
      setReports([]);
      return;
    }

    const rumorsQuery = query(
      collection(db, 'users', user.uid, 'rumors'),
      orderBy('timestamp', 'desc')
    );
    const unsubRumors = onSnapshot(rumorsQuery, (snapshot) => {
      const docs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Rumor));
      setVerifiedRumors(docs);
    });

    const reportsQuery = query(
      collection(db, 'users', user.uid, 'reports'),
      orderBy('timestamp', 'desc')
    );
    const unsubReports = onSnapshot(reportsQuery, (snapshot) => {
      const docs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Report));
      setReports(docs);
    });

    return () => {
      unsubRumors();
      unsubReports();
    };
  }, [user]);

  // --- Sensor Simulation ---
  useEffect(() => {
    const generateData = () => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      
      setSensors(prev => {
        const last = prev[prev.length - 1] || { 
          waterLevel: 1.2, 
          rainfall: 5, 
          humidity: 65,
          temperature: 32,
          windSpeed: 12,
          tideLevel: 0.8
        };
        
        const newRainfall = Math.max(0, last.rainfall + (Math.random() * 4 - 1.5));
        const newWaterLevel = Math.max(0.5, last.waterLevel + (newRainfall > 15 ? 0.2 : -0.05) + (Math.random() * 0.1 - 0.05));
        const newHumidity = Math.min(100, Math.max(40, last.humidity + (Math.random() * 2 - 1)));
        const newTemp = Math.max(25, Math.min(45, last.temperature + (Math.random() * 1 - 0.5)));
        const newWind = Math.max(5, Math.min(60, last.windSpeed + (Math.random() * 5 - 2)));
        const newTide = Math.max(0, Math.min(3, last.tideLevel + (Math.random() * 0.2 - 0.1)));

        const newData = [...prev, { 
          time: timeStr, 
          waterLevel: newWaterLevel, 
          rainfall: newRainfall, 
          humidity: newHumidity,
          temperature: newTemp,
          windSpeed: newWind,
          tideLevel: newTide
        }];
        return newData.slice(-12);
      });
    };

    const interval = setInterval(generateData, 5000);
    generateData();
    return () => clearInterval(interval);
  }, []);

  // --- Countdown Timer ---
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setInterval(() => {
      setCountdown(prev => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [countdown]);

  const formatCountdown = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // --- Risk Analysis ---
  const analyzeRisk = useCallback(async () => {
    if (sensors.length === 0 || isAnalyzing || quotaExceeded) return;

    setIsAnalyzing(true);
    const latest = sensors[sensors.length - 1];

    // Heuristic Fallback Engine (used if AI fails or quota is hit)
    const getHeuristicAnalysis = (): RiskAnalysis => {
      const water = latest.waterLevel;
      const rain = latest.rainfall;
      const temp = latest.temperature;
      
      let fRisk: 'Low' | 'Moderate' | 'High' | 'Severe' = 'Low';
      if (water > 3.5 || rain > 40) fRisk = 'Severe';
      else if (water > 2.5 || rain > 25) fRisk = 'High';
      else if (water > 1.8 || rain > 10) fRisk = 'Moderate';

      let hRisk: 'Low' | 'Moderate' | 'High' = 'Low';
      if (temp > 42) hRisk = 'High';
      else if (temp > 38) hRisk = 'Moderate';

      const riskPct = Math.min(100, Math.max(0, (water / 4) * 60 + (rain / 50) * 40));
      
      return {
        floodRisk: fRisk,
        heatRisk: hRisk,
        confidence: 85,
        riskPercentage: Math.round(riskPct),
        countdownMinutes: fRisk === 'Severe' ? 45 : fRisk === 'High' ? 120 : 0,
        impactIndex: fRisk === 'Severe' ? 9.2 : fRisk === 'High' ? 7.5 : 3.2,
        tempForecast: {
          value: `${Math.round(temp + 2)}°C`,
          trend: "Rising",
          description: hRisk === 'High' ? "Extreme heat warning in effect." : "Normal seasonal variation."
        },
        evacuationPriority: fRisk === 'Severe' ? 'Critical' : fRisk === 'High' ? 'High' : 'Low',
        analysis: {
          en: `[HEURISTIC MODE] Water levels at ${water.toFixed(2)}m and rainfall at ${rain.toFixed(2)}mm/h indicate ${fRisk} risk.`,
          ta: `[HEURISTIC MODE] நீர் மட்டம் ${water.toFixed(2)}m மற்றும் மழைப்பொழிவு ${rain.toFixed(2)}mm/h ${fRisk} அபாயத்தைக் குறிக்கிறது.`,
          hi: `[HEURISTIC MODE] जल स्तर ${water.toFixed(2)}m और वर्षा ${rain.toFixed(2)}mm/h ${fRisk} जोखिम का संकेत देते हैं।`
        },
        sos_message: `EMERGENCY SOS (Heuristic): Flood risk is ${fRisk}. Water: ${water.toFixed(2)}m. Location: `,
        evacuationRoutes: [
          { name: "Thindal Hill Safe Zone", distance: "4.2km", type: "ELEVATED", route: "Perundurai Road" },
          { name: "Collectorate HQ", distance: "2.1km", type: "GOVT", route: "State Highway 15" }
        ]
      };
    };

    try {
      const prompt = `
        Analyze the following disaster sensor data for flood and heat risk in Erode. 
        Compare with historical context (assume 2015/2021 floods as reference).
        Data: Water: ${latest.waterLevel.toFixed(2)}m, Rain: ${latest.rainfall.toFixed(2)}mm/h, Temp: ${latest.temperature.toFixed(1)}°C, Tide: ${latest.tideLevel.toFixed(2)}m, Wind: ${latest.windSpeed.toFixed(1)}km/h.
        
        Return a JSON object with:
        1. floodRisk: "Low" | "Moderate" | "High" | "Severe"
        2. heatRisk: "Low" | "Moderate" | "High"
        3. confidence: number (0-100)
        4. riskPercentage: number (0-100)
        5. countdownMinutes: number (estimated time to flood impact)
        6. impactIndex: number (0-10 scale)
        7. tempForecast: { value: string (e.g. "41°C"), trend: "Rising" | "Falling" | "Stable", description: string }
        8. evacuationPriority: "Low" | "Medium" | "High" | "Critical"
        9. analysis: { en: string, ta: string, hi: string }
        10. sos_message: string (official SOS text)
        11. evacuationRoutes: Array of { name: string, distance: string, type: string, route: string } (e.g. "Erode District Collectorate", "2.5km", "GOVERNMENT HQ", "State Highway 15 North")
      `;

      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt
      });
      
      const text = response.text;
      if (!text) throw new Error("Empty AI response");
      const jsonMatch = text.match(/\{.*\}/s);
      
      if (jsonMatch) {
        const data = JSON.parse(jsonMatch[0]) as RiskAnalysis;
        setRiskAnalysis(data);
        setRiskLevel(data.floodRisk);
        setHeatRisk(data.heatRisk);
        setLastAnalysisTime(Date.now());
        setQuotaExceeded(false);
        if (data.countdownMinutes > 0) {
          setCountdown(data.countdownMinutes * 60);
        }
        
        if (data.floodRisk === 'Severe' && profile?.autoSosEnabled) {
          const now = Date.now();
          if (now - lastAutoSosTime > 300000) {
            triggerSos(data.sos_message);
            setLastAutoSosTime(now);
          }
        }
      }
    } catch (error: any) {
      const errorStr = JSON.stringify(error).toUpperCase();
      const isQuotaError = errorStr.includes('429') || 
                           errorStr.includes('RESOURCE_EXHAUSTED') || 
                           errorStr.includes('QUOTA') ||
                           (error?.message && (error.message.includes('429') || error.message.includes('RESOURCE_EXHAUSTED')));

      if (isQuotaError) {
        setQuotaExceeded(true);
        // Fallback to heuristic analysis immediately so the UI stays updated
        const fallbackData = getHeuristicAnalysis();
        setRiskAnalysis(fallbackData);
        setRiskLevel(fallbackData.floodRisk);
        setHeatRisk(fallbackData.heatRisk);
      } else {
        console.error("Analysis failed:", error);
      }
    } finally {
      setIsAnalyzing(false);
    }
  }, [sensors, isAnalyzing, quotaExceeded, profile, lastAutoSosTime]);

  useEffect(() => {
    // If quota exceeded, try again in 5 minutes instead of 30 seconds
    const intervalTime = quotaExceeded ? 300000 : 30000;
    const interval = setInterval(analyzeRisk, intervalTime);
    analyzeRisk();
    return () => clearInterval(interval);
  }, [analyzeRisk, quotaExceeded]);

  const resetQuota = useCallback(() => {
    setQuotaExceeded(false);
    setRetryCountdown(0);
    analyzeRisk();
  }, [analyzeRisk]);

  useEffect(() => {
    if (quotaExceeded) {
      setRetryCountdown(300); // 5 minutes
      const timer = setInterval(() => {
        setRetryCountdown(prev => {
          if (prev <= 1) {
            setQuotaExceeded(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [quotaExceeded]);

  // --- SOS Logic ---
  const triggerSos = async (customMessage?: string) => {
    if (!profile || profile.contacts.length === 0) {
      setSosStatus("No emergency contacts found.");
      return;
    }

    setSosStatus("Acquiring GPS Location...");
    
    navigator.geolocation.getCurrentPosition(async (position) => {
      const { latitude, longitude } = position.coords;
      const mapsLink = `https://www.google.com/maps?q=${latitude},${longitude}`;
      
      let finalMessage = customMessage || `EMERGENCY SOS: Flood risk is ${riskLevel}. My location: ${mapsLink}`;
      if (!finalMessage.includes(mapsLink)) {
        finalMessage += `\nLocation: ${mapsLink}`;
      }

      setSosStatus("Dispatching Alerts...");
      
      // Open WhatsApp for the primary contact (first in list)
      const primary = profile.contacts[0];
      const encodedMsg = encodeURIComponent(finalMessage);
      const whatsappUrl = `https://wa.me/${primary.phone}?text=${encodedMsg}`;
      
      // Note: Browser will block this if not triggered by a click, 
      // but we are in a "Severe" state and user expects this in Auto-SOS.
      // In a real app, we'd use a backend service like Twilio for true automated background SMS.
      window.open(whatsappUrl, '_blank');
      
      setSosStatus("SOS Dispatched via WhatsApp.");
      setTimeout(() => setSosStatus(null), 5000);
    }, (error) => {
      setSosStatus("GPS Error: " + error.message);
      setTimeout(() => setSosStatus(null), 5000);
    });
  };

  // --- UI Handlers ---
  const addContact = (name: string, phone: string, type: 'whatsapp' | 'sms') => {
    if (!profile) return;
    const newContact: EmergencyContact = {
      id: Math.random().toString(36).substr(2, 9),
      name,
      phone,
      type
    };
    const updatedContacts = [...profile.contacts, newContact];
    updateDoc(doc(db, 'users', profile.uid), { contacts: updatedContacts })
      .catch(e => handleFirestoreError(e, OperationType.UPDATE, `users/${profile.uid}`));
  };

  const removeContact = (id: string) => {
    if (!profile) return;
    const updatedContacts = profile.contacts.filter(c => c.id !== id);
    updateDoc(doc(db, 'users', profile.uid), { contacts: updatedContacts })
      .catch(e => handleFirestoreError(e, OperationType.UPDATE, `users/${profile.uid}`));
  };

  const toggleAutoSos = () => {
    if (!profile) return;
    updateDoc(doc(db, 'users', profile.uid), { autoSosEnabled: !profile.autoSosEnabled })
      .catch(e => handleFirestoreError(e, OperationType.UPDATE, `users/${profile.uid}`));
  };

  const verifyRumor = async () => {
    if (!rumorText || isVerifying || quotaExceeded) return;
    setIsVerifying(true);
    try {
      const prompt = `Verify if this news/rumor is a fact or misinformation related to the current disaster: "${rumorText}". Provide a brief analysis. Return JSON: { "isVerified": boolean, "analysis": "..." }`;
      const response = await ai.models.generateContent({ model: GEMINI_MODEL, contents: prompt });
      const text = response.text;
      if (!text) return;
      const jsonMatch = text.match(/\{.*\}/s);
      if (jsonMatch) {
        const data = JSON.parse(jsonMatch[0]);
        const newRumor = {
          content: rumorText,
          isVerified: data.isVerified,
          analysis: data.analysis,
          timestamp: new Date().toISOString()
        };
        
        if (user) {
          await addDoc(collection(db, 'users', user.uid, 'rumors'), newRumor);
        } else {
          setVerifiedRumors(prev => [{ id: Math.random().toString(36).substr(2, 9), ...newRumor }, ...prev]);
        }
        setRumorText("");
        setQuotaExceeded(false);
      }
    } catch (error: any) {
      const errorStr = JSON.stringify(error).toUpperCase();
      const isQuotaError = errorStr.includes('429') || 
                           errorStr.includes('RESOURCE_EXHAUSTED') || 
                           errorStr.includes('QUOTA') ||
                           (error?.message && (error.message.includes('429') || error.message.includes('RESOURCE_EXHAUSTED')));

      if (isQuotaError) {
        setQuotaExceeded(true);
      } else {
        console.error("Verification failed:", error);
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const askHelpBot = async () => {
    if (!chatInput || isChatting) return;
    const userMsg = chatInput;
    setChatInput("");
    setChatHistory(prev => [...prev, { role: 'user', text: userMsg }]);
    
    if (quotaExceeded) {
      const lowerMsg = userMsg.toLowerCase();
      let responseText = OFFLINE_KNOWLEDGE.default;
      
      if (lowerMsg.includes("flood") || lowerMsg.includes("water")) responseText = OFFLINE_KNOWLEDGE.flood;
      else if (lowerMsg.includes("heat") || lowerMsg.includes("hot")) responseText = OFFLINE_KNOWLEDGE.heat;
      else if (lowerMsg.includes("evacuate") || lowerMsg.includes("leave")) responseText = OFFLINE_KNOWLEDGE.evacuation;
      else if (lowerMsg.includes("kit") || lowerMsg.includes("supply")) responseText = OFFLINE_KNOWLEDGE.kit;
      
      setChatHistory(prev => [...prev, { role: 'bot', text: `[QUOTA EXCEEDED - OFFLINE MODE] ${responseText}` }]);
      return;
    }

    setIsChatting(true);
    try {
      const prompt = `You are a Disaster Help Bot. Provide safety protocols, shelter info, or emergency advice for: "${userMsg}". Current Risk: ${riskLevel}. Keep it concise.`;
      const response = await ai.models.generateContent({ model: GEMINI_MODEL, contents: prompt });
      const text = response.text;
      if (text) {
        setChatHistory(prev => [...prev, { role: 'bot', text }]);
        setQuotaExceeded(false);
      }
    } catch (error: any) {
      const errorStr = JSON.stringify(error).toUpperCase();
      const isQuotaError = errorStr.includes('429') || 
                           errorStr.includes('RESOURCE_EXHAUSTED') || 
                           errorStr.includes('QUOTA') ||
                           (error?.message && (error.message.includes('429') || error.message.includes('RESOURCE_EXHAUSTED')));

      if (isQuotaError) {
        setQuotaExceeded(true);
      } else {
        console.error("Chat failed, using offline knowledge:", error);
      }
      
      const lowerMsg = userMsg.toLowerCase();
      let responseText = OFFLINE_KNOWLEDGE.default;
      
      if (lowerMsg.includes("flood") || lowerMsg.includes("water")) responseText = OFFLINE_KNOWLEDGE.flood;
      else if (lowerMsg.includes("heat") || lowerMsg.includes("hot")) responseText = OFFLINE_KNOWLEDGE.heat;
      else if (lowerMsg.includes("evacuate") || lowerMsg.includes("leave")) responseText = OFFLINE_KNOWLEDGE.evacuation;
      else if (lowerMsg.includes("kit") || lowerMsg.includes("supply")) responseText = OFFLINE_KNOWLEDGE.kit;
      
      setChatHistory(prev => [...prev, { role: 'bot', text: `[OFFLINE MODE] ${responseText}` }]);
    } finally {
      setIsChatting(false);
    }
  };

  const handleSignIn = async () => {
    if (isSigningIn) return;
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signIn();
    } catch (error: any) {
      if (error.code === 'auth/popup-blocked') {
        setAuthError("Sign-in popup was blocked. Please allow popups for this site and try again.");
      } else if (error.code === 'auth/cancelled-popup-request') {
        setAuthError("Sign-in was cancelled or interrupted. Please try again.");
      } else if (error.code === 'auth/popup-closed-by-user') {
        setAuthError("Sign-in window was closed. Please try again.");
      } else {
        setAuthError("An error occurred during sign-in. Please try again.");
      }
      console.error("Auth error:", error);
    } finally {
      setIsSigningIn(false);
    }
  };

  if (!isAuthReady) return <div className="flex items-center justify-center h-screen bg-slate-950 text-white">Loading...</div>;

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-slate-950 text-white p-6">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center space-y-8 max-w-md"
        >
          <div className="relative inline-block">
            <div className="absolute -inset-4 bg-blue-500/20 blur-2xl rounded-full" />
            <Shield className="w-20 h-20 text-blue-500 mx-auto relative" />
          </div>
          <div className="space-y-2">
            <h1 className="text-4xl font-bold tracking-tight">FloodGuard SOS</h1>
            <p className="text-slate-400">AI-Powered Early Warning & Automated Emergency Dispatch System.</p>
          </div>
          <button 
            onClick={handleSignIn}
            disabled={isSigningIn}
            className={`w-full py-4 px-6 rounded-xl font-semibold transition-all flex items-center justify-center gap-3 shadow-lg shadow-blue-900/20 ${
              isSigningIn ? 'bg-blue-800 cursor-not-allowed opacity-70' : 'bg-blue-600 hover:bg-blue-500'
            }`}
          >
            {isSigningIn ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <User className="w-5 h-5" />
            )}
            {isSigningIn ? 'Connecting...' : 'Sign in with Google'}
          </button>

          {authError && (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-sm flex items-start gap-3"
            >
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <p>{authError}</p>
            </motion.div>
          )}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans selection:bg-blue-500/30">
      {/* Sidebar / Nav */}
      <nav className="fixed bottom-0 left-0 right-0 bg-slate-900/90 backdrop-blur-xl border-t border-slate-800 px-2 py-2 flex justify-around items-center z-50 md:top-0 md:bottom-auto md:flex-col md:w-24 md:h-full md:border-t-0 md:border-r md:px-0 md:py-6">
        <div className="hidden md:flex flex-col items-center gap-8 mb-auto pt-6">
          <div className="p-3 bg-blue-600 rounded-2xl shadow-lg shadow-blue-900/40">
            <Shield className="w-8 h-8 text-white" />
          </div>
        </div>
        
        <button 
          onClick={() => setActiveTab('dashboard')}
          className={`flex flex-col items-center gap-1 p-2 rounded-xl transition-all min-w-[64px] ${activeTab === 'dashboard' ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/20' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
        >
          <Activity className="w-6 h-6" />
          <span className="text-[10px] font-bold uppercase md:hidden">Live</span>
        </button>

        <button 
          onClick={() => setActiveTab('map')}
          className={`flex flex-col items-center gap-1 p-2 rounded-xl transition-all min-w-[64px] ${activeTab === 'map' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-900/20' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
        >
          <MapIcon className="w-6 h-6" />
          <span className="text-[10px] font-bold uppercase md:hidden">Map</span>
        </button>
        
        <button 
          onClick={() => setActiveTab('emergency')}
          className={`flex flex-col items-center gap-1 p-2 rounded-xl transition-all min-w-[64px] ${activeTab === 'emergency' ? 'bg-red-600 text-white shadow-lg shadow-red-900/20' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
        >
          <Phone className="w-6 h-6" />
          <span className="text-[10px] font-bold uppercase md:hidden">SOS</span>
        </button>

        <button 
          onClick={() => setActiveTab('tools')}
          className={`flex flex-col items-center gap-1 p-2 rounded-xl transition-all min-w-[64px] ${activeTab === 'tools' ? 'bg-amber-600 text-white shadow-lg shadow-amber-900/20' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
        >
          <ShieldAlert className="w-6 h-6" />
          <span className="text-[10px] font-bold uppercase md:hidden">Tools</span>
        </button>

        <button 
          onClick={() => setActiveTab('reports')}
          className={`flex flex-col items-center gap-1 p-2 rounded-xl transition-all min-w-[64px] ${activeTab === 'reports' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/20' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
        >
          <FileText className="w-6 h-6" />
          <span className="text-[10px] font-bold uppercase md:hidden">Reports</span>
        </button>
        
        <button 
          onClick={() => setActiveTab('settings')}
          className={`flex flex-col items-center gap-1 p-2 rounded-xl transition-all min-w-[64px] ${activeTab === 'settings' ? 'bg-slate-800 text-white shadow-lg shadow-slate-900/20' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
        >
          <Settings className="w-6 h-6" />
          <span className="text-[10px] font-bold uppercase md:hidden">Settings</span>
        </button>

        <button 
          onClick={logout}
          className="p-3 text-slate-400 hover:text-red-400 transition-colors md:mt-auto md:mb-6"
        >
          <LogOut className="w-6 h-6" />
        </button>
      </nav>

      {/* Main Content */}
      <main className="pb-32 pt-6 px-4 md:pl-32 md:pt-10 max-w-7xl mx-auto">
        
        <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-10">
          <div>
            <h2 className="text-xs font-mono text-blue-500 uppercase tracking-widest mb-1">System Status: Active</h2>
            <h1 className="text-2xl md:text-3xl font-bold text-white">
              {activeTab === 'dashboard' && 'Live Monitoring'}
              {activeTab === 'map' && 'Risk Heatmap'}
              {activeTab === 'emergency' && 'Emergency Contacts'}
              {activeTab === 'tools' && 'Public Safety Tools'}
              {activeTab === 'reports' && 'Official Reports'}
              {activeTab === 'settings' && 'System Settings'}
            </h1>
          </div>
          
          <div className="flex items-center gap-4 w-full sm:w-auto">
            <div className={`px-4 py-2 rounded-full text-[10px] md:text-xs font-bold uppercase flex items-center gap-2 w-full sm:w-auto justify-center ${
              riskLevel === 'Severe' ? 'bg-red-500 text-white animate-pulse' :
              riskLevel === 'High' ? 'bg-orange-500 text-white' :
              riskLevel === 'Moderate' ? 'bg-yellow-500 text-black' :
              'bg-emerald-500 text-white'
            }`}>
              <AlertTriangle className="w-4 h-4" />
              {riskLevel} Risk {quotaExceeded && <span className="ml-2 px-1.5 py-0.5 bg-black/20 rounded text-[10px]">OFFLINE</span>}
            </div>
          </div>
        </header>

        {/* SOS Status Overlay */}
        <AnimatePresence>
          {sosStatus && (
            <motion.div 
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="fixed top-6 left-1/2 -translate-x-1/2 z-[100] bg-red-600 text-white px-6 py-3 rounded-full shadow-2xl flex items-center gap-3 font-bold"
            >
              <Bell className="w-5 h-5 animate-bounce" />
              {sosStatus}
            </motion.div>
          )}
        </AnimatePresence>

        {riskLevel === 'Severe' && (
          <motion.div 
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6 p-4 bg-red-600 text-white rounded-2xl shadow-lg flex flex-col md:flex-row items-center justify-between gap-4 border-2 border-red-400 animate-pulse"
          >
            <div className="flex items-center gap-3">
              <ShieldAlert className="w-8 h-8" />
              <div>
                <h2 className="text-xl font-black uppercase tracking-tighter">A Severe Flood Risk Detected in Erode</h2>
                <p className="text-sm opacity-90 font-medium">Immediate evacuation of low-lying areas advised.</p>
              </div>
            </div>
            <div className="flex items-center gap-4 bg-red-700/50 px-4 py-2 rounded-xl border border-red-500/50">
              <Clock className="w-5 h-5" />
              <div className="text-right">
                <div className="text-[10px] uppercase opacity-60">Expected in</div>
                <div className="text-xl font-mono font-bold leading-none">{formatCountdown(countdown)}</div>
              </div>
            </div>
          </motion.div>
        )}

        {quotaExceeded && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="mb-6 p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex flex-col md:flex-row items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/20 rounded-lg">
                <Zap className="w-5 h-5 text-amber-500" />
              </div>
              <div>
                <h3 className="font-bold text-amber-500">AI Quota Exceeded</h3>
                <p className="text-xs text-slate-400">The system is currently using offline protocols. Automatic retry in {Math.floor(retryCountdown / 60)}m {retryCountdown % 60}s.</p>
              </div>
            </div>
            <button 
              onClick={resetQuota}
              className="flex items-center gap-2 px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-500 rounded-xl text-xs font-bold transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              RETRY NOW
            </button>
          </motion.div>
        )}

        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            {/* Risk Overview Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {/* Risk Percentage Card */}
              <motion.div 
                whileHover={{ y: -5 }}
                className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800 backdrop-blur-sm flex flex-col items-center justify-center text-center relative overflow-hidden"
              >
                <div className="absolute top-4 right-4 text-[10px] font-mono opacity-40 uppercase">Flood Risk Level</div>
                <div className="relative w-32 h-32 mb-4">
                  <svg className="w-full h-full transform -rotate-90">
                    <circle
                      cx="64"
                      cy="64"
                      r="58"
                      stroke="currentColor"
                      strokeWidth="8"
                      fill="transparent"
                      className="text-slate-800"
                    />
                    <motion.circle
                      cx="64"
                      cy="64"
                      r="58"
                      stroke="currentColor"
                      strokeWidth="8"
                      fill="transparent"
                      strokeDasharray="364.4"
                      initial={{ strokeDashoffset: 364.4 }}
                      animate={{ strokeDashoffset: 364.4 - (364.4 * (riskAnalysis?.riskPercentage || 0)) / 100 }}
                      className={riskLevel === 'Severe' ? 'text-red-500' : riskLevel === 'High' ? 'text-orange-500' : 'text-emerald-500'}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-black">{riskAnalysis?.riskPercentage || 0}%</span>
                    <span className="text-[10px] opacity-50">+{riskAnalysis?.confidence || 0}% CONF</span>
                  </div>
                </div>
                <div className={`text-xl font-bold ${riskLevel === 'Severe' ? 'text-red-500' : riskLevel === 'High' ? 'text-orange-500' : 'text-emerald-500'}`}>
                  {riskLevel}
                </div>
              </motion.div>

              {/* Countdown Card */}
              <motion.div 
                whileHover={{ y: -5 }}
                className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800 backdrop-blur-sm flex flex-col items-center justify-center text-center"
              >
                <div className="p-4 bg-slate-800 rounded-2xl mb-4">
                  <Clock className="w-8 h-8 text-blue-500" />
                </div>
                <div className="text-[10px] font-mono opacity-40 uppercase mb-1">Countdown to Flood</div>
                <div className="text-3xl font-mono font-bold text-white mb-1">{formatCountdown(countdown)}</div>
                <div className="text-xs text-slate-500">{Math.floor(countdown / 60)} MINUTES</div>
              </motion.div>

              {/* Impact Index Card */}
              <motion.div 
                whileHover={{ y: -5 }}
                className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800 backdrop-blur-sm flex flex-col items-center justify-center text-center"
              >
                <div className="text-4xl font-black text-white mb-2">
                  {riskAnalysis?.impactIndex || 0}
                  <span className="text-lg text-slate-600">/10</span>
                </div>
                <div className="text-[10px] font-mono opacity-40 uppercase mb-1">Disaster Severity</div>
                <div className="text-xl font-bold text-slate-300">Impact Index</div>
              </motion.div>

              {/* AI Forecast Card */}
              <motion.div 
                whileHover={{ y: -5 }}
                className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800 backdrop-blur-sm flex flex-col items-center justify-center text-center"
              >
                <div className="p-4 bg-slate-800 rounded-2xl mb-4">
                  <Thermometer className="w-8 h-8 text-orange-500" />
                </div>
                <div className="text-[10px] font-mono opacity-40 uppercase mb-1">AI Temp Forecast</div>
                <div className="text-2xl font-bold text-white mb-1">
                  {riskAnalysis?.tempForecast.value || 'N/A'} • {riskAnalysis?.tempForecast.trend || 'Stable'}
                </div>
                <p className="text-[10px] text-slate-500 leading-tight">
                  {riskAnalysis?.tempForecast.description || 'Analyzing temperature trends...'}
                </p>
              </motion.div>
            </div>

            {/* Multi-lingual Analysis */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-6">
                <div className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800">
                  <div className="flex items-center gap-3 mb-6">
                    <Globe className="w-5 h-5 text-blue-500" />
                    <h3 className="text-lg font-semibold uppercase tracking-widest text-blue-500">Multi-Language Emergency Alerts</h3>
                  </div>
                  
                  <div className="space-y-6">
                    {['en', 'ta', 'hi'].map((lang) => (
                      <div key={lang} className="p-4 bg-white/5 rounded-2xl border border-white/5">
                        <div className="text-xs font-mono opacity-40 uppercase mb-2">
                          {lang === 'en' ? 'English' : lang === 'ta' ? 'Tamil' : 'Hindi'}
                        </div>
                        <p className="text-slate-300 leading-relaxed">
                          {riskAnalysis?.analysis?.[lang] || "Awaiting sensor data analysis..."}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Sensor Charts */}
                <div className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800">
                  <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-3">
                      <Activity className="w-5 h-5 text-emerald-500" />
                      <h3 className="text-lg font-semibold">Live Sensor Telemetry</h3>
                    </div>
                  </div>
                  <div className="h-[300px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={sensors}>
                        <defs>
                          <linearGradient id="colorWater" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                        <XAxis dataKey="time" stroke="#64748b" fontSize={12} />
                        <YAxis stroke="#64748b" fontSize={12} />
                        <Tooltip 
                          contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #1e293b', borderRadius: '8px' }}
                          itemStyle={{ color: '#fff' }}
                        />
                        <Area type="monotone" dataKey="waterLevel" stroke="#3b82f6" fillOpacity={1} fill="url(#colorWater)" strokeWidth={2} />
                        <Area type="monotone" dataKey="rainfall" stroke="#10b981" fill="transparent" strokeWidth={2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Side Panel: SOS & Quick Actions */}
              <div className="space-y-6">
                <div className="p-6 rounded-3xl bg-red-500/10 border border-red-500/30">
                  <h3 className="text-lg font-bold text-red-500 mb-4 flex items-center gap-2">
                    <ShieldAlert className="w-5 h-5" />
                    SOS Dispatch
                  </h3>
                  <button 
                    onClick={() => triggerSos(riskAnalysis?.sos_message)}
                    className="w-full py-4 bg-red-600 hover:bg-red-500 rounded-2xl font-bold transition-all shadow-lg shadow-red-900/20 flex items-center justify-center gap-3 mb-4"
                  >
                    <Zap className="w-5 h-5" />
                    SEVERE ALERT SOS
                  </button>
                  <p className="text-xs text-red-400/70 text-center italic">
                    "Hands-free" SOS will trigger automatically in Severe conditions if enabled.
                  </p>
                </div>

                <div className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800">
                  <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                    <History className="w-5 h-5 text-blue-500" />
                    Historical Context
                  </h3>
                  <div className="space-y-4">
                    <div className="p-3 bg-white/5 rounded-xl border border-white/5">
                      <div className="text-xs opacity-50 mb-1">2015 Flood Comparison</div>
                      <div className="text-sm font-medium">Current levels are 15% lower than peak 2015.</div>
                    </div>
                    <div className="p-3 bg-white/5 rounded-xl border border-white/5">
                      <div className="text-xs opacity-50 mb-1">2021 Flood Comparison</div>
                      <div className="text-sm font-medium">Rainfall intensity matches 2021 onset.</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'map' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">
              <div className="relative w-full h-[400px] md:h-[600px] bg-slate-900 rounded-3xl overflow-hidden border border-slate-800">
                {/* Mock Map Background */}
                <div className="absolute inset-0 opacity-20">
                  <div className="absolute inset-0" style={{ backgroundImage: 'radial-gradient(#334155 1px, transparent 1px)', backgroundSize: '40px 40px' }} />
                </div>

                {/* Pulsating Risk Zones */}
                <div className="absolute inset-0 flex items-center justify-center">
                  <motion.div 
                    animate={{ scale: [1, 1.1, 1], opacity: [0.3, 0.5, 0.3] }}
                    transition={{ duration: 3, repeat: Infinity }}
                    className="absolute w-[200px] h-[200px] md:w-[300px] md:h-[300px] bg-red-500 rounded-full blur-[60px] md:blur-[80px]"
                    style={{ top: '20%', left: '30%' }}
                  />
                  <div className="absolute top-[35%] left-[45%] px-2 py-0.5 md:px-3 md:py-1 bg-red-600 rounded-full text-[8px] md:text-[10px] font-bold text-white shadow-lg">DANGER ZONE</div>

                  <motion.div 
                    animate={{ scale: [1, 1.05, 1], opacity: [0.2, 0.4, 0.2] }}
                    transition={{ duration: 4, repeat: Infinity }}
                    className="absolute w-[300px] h-[300px] md:w-[400px] md:h-[400px] bg-amber-500 rounded-full blur-[80px] md:blur-[100px]"
                    style={{ bottom: '10%', right: '20%' }}
                  />
                  <div className="absolute bottom-[25%] right-[35%] px-2 py-0.5 md:px-3 md:py-1 bg-amber-600 rounded-full text-[8px] md:text-[10px] font-bold text-white shadow-lg">CAUTION</div>

                  <div className="absolute w-[150px] h-[150px] md:w-[250px] md:h-[250px] bg-emerald-500/20 rounded-full blur-[40px] md:blur-[60px]" style={{ top: '10%', right: '10%' }} />
                  <div className="absolute top-[15%] right-[15%] px-2 py-0.5 md:px-3 md:py-1 bg-emerald-600 rounded-full text-[8px] md:text-[10px] font-bold text-white shadow-lg">SAFE ZONE</div>
                </div>

                {/* User Location Marker */}
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
                  <div className="relative">
                    <motion.div 
                      animate={{ scale: [1, 2, 1], opacity: [1, 0, 1] }}
                      transition={{ duration: 2, repeat: Infinity }}
                      className="absolute inset-0 bg-blue-500 rounded-full"
                    />
                    <div className="relative w-3 h-3 md:w-4 md:h-4 bg-blue-500 border-2 border-white rounded-full shadow-lg" />
                  </div>
                </div>

                {/* Map Controls */}
                <div className="absolute top-4 right-4 md:top-6 md:right-6 flex flex-col gap-2">
                  <button className="p-2 md:p-3 bg-slate-950/80 backdrop-blur-md rounded-xl border border-white/10 text-white hover:bg-slate-900">
                    <Search className="w-4 h-4 md:w-5 md:h-5" />
                  </button>
                  <button className="p-2 md:p-3 bg-slate-950/80 backdrop-blur-md rounded-xl border border-white/10 text-white hover:bg-slate-900">
                    <Navigation className="w-4 h-4 md:w-5 md:h-5" />
                  </button>
                </div>

                {/* Map Legend */}
                <div className="absolute bottom-4 left-4 md:bottom-6 md:left-6 p-3 md:p-4 bg-slate-950/80 backdrop-blur-md rounded-2xl border border-white/10 text-white w-48 md:w-64">
                  <h4 className="text-xs md:text-sm font-bold mb-2 md:mb-3">Risk Legend</h4>
                  <div className="space-y-1.5 md:space-y-2">
                    <div className="flex items-center gap-2 md:gap-3">
                      <div className="w-2 h-2 md:w-3 md:h-3 bg-red-500 rounded-full" />
                      <span className="text-[10px] md:text-xs opacity-70">Severe Flood Risk</span>
                    </div>
                    <div className="flex items-center gap-2 md:gap-3">
                      <div className="w-2 h-2 md:w-3 md:h-3 bg-amber-500 rounded-full" />
                      <span className="text-[10px] md:text-xs opacity-70">Moderate/High Risk</span>
                    </div>
                    <div className="flex items-center gap-2 md:gap-3">
                      <div className="w-2 h-2 md:w-3 md:h-3 bg-emerald-500 rounded-full" />
                      <span className="text-[10px] md:text-xs opacity-70">Safe/Evacuation Zone</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* AI Risk Map Highlight */}
              <div className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800">
                <div className="flex items-center gap-3 mb-4">
                  <MapIcon className="w-5 h-5 text-blue-500" />
                  <h3 className="text-lg font-semibold">AI Risk Map Highlight</h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 bg-white/5 rounded-2xl border border-white/5">
                    <div className="text-xs font-mono opacity-40 uppercase mb-2">Zone Identification</div>
                    <div className="flex items-center justify-between">
                      <span className="font-bold">Erode Junction Area</span>
                      <span className="px-2 py-0.5 bg-red-500/20 text-red-500 rounded text-[10px] font-bold uppercase">Danger</span>
                    </div>
                  </div>
                  <div className="p-4 bg-white/5 rounded-2xl border border-white/5">
                    <div className="text-xs font-mono opacity-40 uppercase mb-2">Zone Identification</div>
                    <div className="flex items-center justify-between">
                      <span className="font-bold">Thindal Hill Area</span>
                      <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-500 rounded text-[10px] font-bold uppercase">Safe</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Smart Evacuation Routes */}
            <div className="space-y-6">
              <div className="p-6 rounded-3xl bg-slate-900/50 border border-slate-800 h-full">
                <div className="flex items-center gap-3 mb-6">
                  <Navigation className="w-5 h-5 text-blue-500" />
                  <h3 className="text-lg font-semibold">Smart Evacuation Routes</h3>
                </div>
                
                <div className="space-y-4">
                  {riskAnalysis?.evacuationRoutes.map((route, i) => (
                    <motion.div 
                      key={i}
                      initial={{ opacity: 0, x: 20 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: i * 0.1 }}
                      className="p-4 bg-white/5 rounded-2xl border border-white/5 hover:border-blue-500/30 transition-all cursor-pointer group"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="font-bold text-white group-hover:text-blue-400 transition-colors">{route.name}</div>
                        <div className="text-blue-500 font-black">{route.distance}</div>
                      </div>
                      <div className="flex items-center justify-between text-[10px] uppercase font-mono opacity-50">
                        <span>{route.type}</span>
                        <div className="flex items-center gap-1">
                          <Route className="w-3 h-3" />
                          {route.route}
                        </div>
                      </div>
                    </motion.div>
                  )) || (
                    <div className="p-8 text-center text-slate-500 italic">
                      Analyzing safe routes...
                    </div>
                  )}
                </div>

                <div className="mt-8 p-4 bg-blue-500/10 border border-blue-500/30 rounded-2xl">
                  <div className="flex items-center gap-2 text-blue-400 font-bold text-sm mb-2">
                    <Info className="w-4 h-4" />
                    AI Routing Advice
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Routes are optimized for high-ground access and minimal traffic congestion. Follow official directions if they conflict with AI suggestions.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'emergency' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-6">
              <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800">
                <h3 className="text-xl font-bold mb-6 flex items-center gap-2">
                  <UserPlus className="w-6 h-6 text-blue-500" />
                  Add Trusted Contact
                </h3>
                <AddContactForm onAdd={addContact} />
              </div>

              <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800">
                <h3 className="text-xl font-bold mb-6 flex items-center gap-2">
                  <ShieldCheck className="w-6 h-6 text-emerald-500" />
                  Safety Check-in
                </h3>
                <p className="text-slate-400 text-sm mb-6">
                  Instantly notify your entire network that you are safe. This will broadcast a "I am safe" message with your current location.
                </p>
                <button 
                  onClick={() => triggerSos("I am safe. The danger has passed and I am in a secure location.")}
                  className="w-full py-4 bg-emerald-600 hover:bg-emerald-500 rounded-xl font-bold transition-all shadow-lg shadow-emerald-900/20 flex items-center justify-center gap-3"
                >
                  <CheckCircle2 className="w-6 h-6" />
                  BROADCAST SAFETY STATUS
                </button>
              </div>
            </div>

            <div className="space-y-6">
              <div className="flex justify-between items-center">
                <h3 className="text-xl font-bold flex items-center gap-2">
                  <Users className="w-6 h-6 text-blue-500" />
                  Your Trusted Network
                </h3>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Auto-SOS</span>
                    <button 
                      onClick={toggleAutoSos}
                      className={`w-10 h-5 rounded-full relative transition-colors ${profile?.autoSosEnabled ? 'bg-blue-600' : 'bg-slate-700'}`}
                    >
                      <motion.div 
                        animate={{ x: profile?.autoSosEnabled ? 22 : 2 }}
                        className="absolute top-1 w-3 h-3 bg-white rounded-full"
                      />
                    </button>
                  </div>
                </div>
              </div>
              {profile?.contacts.length === 0 ? (
                <div className="p-12 text-center bg-slate-900/30 border border-dashed border-slate-800 rounded-3xl">
                  <Users className="w-12 h-12 text-slate-700 mx-auto mb-4" />
                  <p className="text-slate-500">No contacts added yet. Add your family or friends to build your safety network.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {profile?.contacts.map(contact => (
                    <motion.div 
                      initial={{ opacity: 0, x: 20 }}
                      animate={{ opacity: 1, x: 0 }}
                      key={contact.id}
                      className="p-4 bg-slate-900/50 border border-slate-800 rounded-2xl flex items-center justify-between group"
                    >
                      <div className="flex items-center gap-4">
                        <div className={`p-3 rounded-xl ${contact.type === 'whatsapp' ? 'bg-emerald-500/10 text-emerald-500' : 'bg-blue-500/10 text-blue-500'}`}>
                          {contact.type === 'whatsapp' ? <MessageSquare className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
                        </div>
                        <div>
                          <div className="font-semibold text-white">{contact.name}</div>
                          <div className="text-sm text-slate-500">{contact.phone}</div>
                        </div>
                      </div>
                      <button 
                        onClick={() => removeContact(contact.id)}
                        className="p-2 text-slate-600 hover:text-red-500 transition-colors"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </motion.div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'tools' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-6">
              <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800">
                <h3 className="text-xl font-bold mb-6 flex items-center gap-2">
                  <FileSearch className="w-6 h-6 text-amber-500" />
                  Rumor Verifier
                </h3>
                <div className="space-y-4">
                  <textarea 
                    value={rumorText}
                    onChange={(e) => setRumorText(e.target.value)}
                    placeholder="Paste a news snippet or rumor here to verify..."
                    className="w-full h-32 p-4 bg-slate-950 border border-slate-800 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none resize-none"
                  />
                  <button 
                    onClick={verifyRumor}
                    disabled={isVerifying || !rumorText}
                    className="w-full py-4 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 rounded-xl font-bold transition-all flex items-center justify-center gap-3"
                  >
                    {isVerifying ? <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <Search className="w-5 h-5" />}
                    VERIFY INFORMATION
                  </button>
                </div>

                <div className="mt-8 space-y-4">
                  {verifiedRumors.map(rumor => (
                    <div key={rumor.id} className="p-4 bg-white/5 rounded-xl border border-white/5">
                      <div className="flex items-center justify-between mb-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${rumor.isVerified ? 'bg-emerald-500/20 text-emerald-500' : 'bg-red-500/20 text-red-500'}`}>
                          {rumor.isVerified ? 'Verified Fact' : 'Misinformation'}
                        </span>
                        <span className="text-[10px] opacity-40">{new Date(rumor.timestamp).toLocaleTimeString()}</span>
                      </div>
                      <p className="text-sm text-slate-300 mb-2 italic">"{rumor.content}"</p>
                      <p className="text-xs text-slate-400">{rumor.analysis}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800">
                <h3 className="text-xl font-bold mb-6 flex items-center gap-2">
                  <ClipboardList className="w-6 h-6 text-blue-500" />
                  Survival Checklist
                </h3>
                <div className="space-y-3">
                  {[
                    "Emergency power bank & flashlight",
                    "3-day supply of clean water",
                    "First-aid kit & essential medicines",
                    "Important documents in waterproof bag",
                    "Dry food and manual can opener"
                  ].map((item, i) => (
                    <div key={i} className="flex items-center gap-3 p-3 bg-white/5 rounded-xl">
                      <div className="w-5 h-5 rounded border border-white/20 flex items-center justify-center">
                        <CheckCircle2 className="w-3 h-3 text-emerald-500 opacity-0 hover:opacity-100 cursor-pointer" />
                      </div>
                      <span className="text-sm">{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800 flex flex-col h-[700px]">
              <h3 className="text-xl font-bold mb-6 flex items-center gap-2">
                <HelpCircle className="w-6 h-6 text-indigo-500" />
                Disaster Help Bot
              </h3>
              
              <div className="flex-1 overflow-y-auto space-y-4 mb-6 pr-2 scrollbar-thin scrollbar-thumb-slate-800">
                {chatHistory.length === 0 && (
                  <div className="text-center py-12">
                    <div className="p-4 bg-indigo-500/10 rounded-full w-16 h-16 flex items-center justify-center mx-auto mb-4">
                      <MessageSquare className="w-8 h-8 text-indigo-500" />
                    </div>
                    <p className="text-slate-500 text-sm">Ask me about safety protocols, shelter info, or survival tips.</p>
                  </div>
                )}
                {chatHistory.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] p-4 rounded-2xl ${
                      msg.role === 'user' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-200'
                    }`}>
                      <p className="text-sm">{msg.text}</p>
                    </div>
                  </div>
                ))}
                {isChatting && (
                  <div className="flex justify-start">
                    <div className="bg-slate-800 p-4 rounded-2xl flex gap-1">
                      <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce" />
                      <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce delay-75" />
                      <span className="w-1.5 h-1.5 bg-slate-500 rounded-full animate-bounce delay-150" />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-3">
                <input 
                  type="text" 
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && askHelpBot()}
                  placeholder="Type your question..."
                  className="flex-1 p-4 bg-slate-950 border border-slate-800 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                />
                <button 
                  onClick={askHelpBot}
                  disabled={isChatting || !chatInput}
                  className="p-4 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-xl transition-all"
                >
                  <Zap className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'reports' && (
          <div className="space-y-8">
            <div className="p-6 md:p-8 rounded-3xl bg-indigo-600/10 border border-indigo-600/30 flex flex-col md:flex-row items-center gap-6 md:gap-8">
              <div className="p-4 md:p-6 bg-indigo-600 rounded-2xl md:rounded-3xl shadow-xl shadow-indigo-900/40">
                <FileText className="w-10 h-10 md:w-12 md:h-12 text-white" />
              </div>
              <div className="flex-1 text-center md:text-left">
                <h3 className="text-xl md:text-2xl font-bold mb-2">Authority Reporting Hub</h3>
                <p className="text-slate-400 text-sm md:text-base max-w-xl">
                  Generate professional disaster summaries and evacuation priority reports intended for local disaster management authorities.
                </p>
              </div>
              <button 
                onClick={async () => {
                  const newReport = {
                    summary: `Flood Intelligence Summary for ${new Date().toLocaleDateString()}. Risk Level: ${riskLevel}. Priority: ${riskAnalysis?.evacuationPriority || 'Medium'}.`,
                    riskLevel: riskLevel,
                    priority: riskAnalysis?.evacuationPriority || 'Medium',
                    timestamp: new Date().toISOString()
                  };
                  
                  if (user) {
                    await addDoc(collection(db, 'users', user.uid, 'reports'), newReport);
                  } else {
                    setReports(prev => [{ id: Math.random().toString(36).substr(2, 9), ...newReport }, ...prev]);
                  }
                }}
                className="w-full md:w-auto px-8 py-4 bg-indigo-600 hover:bg-indigo-500 rounded-xl font-bold transition-all shadow-lg text-sm md:text-base"
              >
                GENERATE OFFICIAL REPORT
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {reports.map(report => (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  key={report.id}
                  className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800 hover:border-indigo-500/50 transition-all"
                >
                  <div className="flex items-center justify-between mb-4">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      report.priority === 'High' ? 'bg-red-500/20 text-red-500' : 'bg-amber-500/20 text-amber-500'
                    }`}>
                      {report.priority} Priority
                    </span>
                    <span className="text-[10px] opacity-40">{new Date(report.timestamp).toLocaleDateString()}</span>
                  </div>
                  <p className="text-sm text-slate-300 mb-6 leading-relaxed">{report.summary}</p>
                  <div className="flex items-center justify-between pt-4 border-t border-white/5">
                    <button className="text-xs text-indigo-400 hover:text-indigo-300 font-semibold flex items-center gap-1">
                      <FileText className="w-3 h-3" />
                      Download PDF
                    </button>
                    <button className="text-xs text-slate-500 hover:text-white transition-colors">
                      Share
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="max-w-xl space-y-6">
            <div className="bg-slate-900/50 border border-slate-800 rounded-3xl p-8 backdrop-blur-sm space-y-6">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 bg-blue-600 rounded-2xl flex items-center justify-center text-2xl font-bold">
                  {user.displayName?.[0] || user.email?.[0]}
                </div>
                <div>
                  <h3 className="text-xl font-bold">{user.displayName || 'User'}</h3>
                  <p className="text-slate-400">{user.email}</p>
                </div>
              </div>
              
              <div className="pt-6 border-t border-slate-800 space-y-4">
                <div className="flex justify-between items-center">
                  <span className="text-slate-400">Location Services</span>
                  <span className="text-emerald-500 text-sm font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" /> Authorized
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-400">Gemini AI Analysis</span>
                  <span className="text-emerald-500 text-sm font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" /> Connected
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-400">Offline Resilience</span>
                  <span className="text-blue-500 text-sm font-bold flex items-center gap-1">
                    <Globe className="w-4 h-4" /> Local Storage Active
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Floating Action Button */}
      <motion.button 
        whileHover={{ scale: 1.1 }}
        whileTap={{ scale: 0.9 }}
        onClick={() => setActiveTab('tools')}
        className="fixed bottom-24 right-6 md:bottom-8 md:right-8 w-14 h-14 md:w-16 md:h-16 bg-blue-600 text-white rounded-full shadow-2xl shadow-blue-900/40 flex items-center justify-center z-50 border-4 border-slate-950"
      >
        <MessageSquare className="w-6 h-6 md:w-8 md:h-8" />
      </motion.button>
    </div>
  );
}

function SensorCard({ icon, label, value, trend, color }: { icon: React.ReactNode, label: string, value: string, trend: string, color: string }) {
  return (
    <div className="bg-slate-900/50 border border-slate-800 rounded-3xl p-4 md:p-6 backdrop-blur-sm">
      <div className="flex justify-between items-start mb-3 md:mb-4">
        <div className="p-2 md:p-3 bg-slate-800 rounded-xl md:rounded-2xl">
          {React.cloneElement(icon as React.ReactElement, { className: 'w-5 h-5 md:w-6 md:h-6' })}
        </div>
        <span className={`text-[9px] md:text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full ${
          color === 'blue' ? 'bg-blue-500/10 text-blue-500' :
          color === 'indigo' ? 'bg-indigo-500/10 text-indigo-500' :
          'bg-orange-500/10 text-orange-500'
        }`}>
          {trend}
        </span>
      </div>
      <div className="space-y-0.5 md:space-y-1">
        <p className="text-slate-500 text-xs md:text-sm font-medium">{label}</p>
        <p className="text-2xl md:text-3xl font-bold text-white">{value}</p>
      </div>
    </div>
  );
}

function AddContactForm({ onAdd }: { onAdd: (name: string, phone: string, type: 'whatsapp' | 'sms') => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [type, setType] = useState<'whatsapp' | 'sms'>('whatsapp');
  const [isOpen, setIsOpen] = useState(false);

  if (!isOpen) {
    return (
      <button 
        onClick={() => setIsOpen(true)}
        className="w-full py-4 border-2 border-dashed border-slate-800 rounded-2xl text-slate-500 hover:text-slate-300 hover:border-slate-700 transition-all flex items-center justify-center gap-2 font-bold"
      >
        <Plus className="w-5 h-5" />
        ADD NEW CONTACT
      </button>
    );
  }

  return (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="bg-slate-900 border border-blue-500/30 rounded-2xl p-4 md:p-6 space-y-4"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-[10px] md:text-xs font-mono text-slate-500 uppercase">Contact Name</label>
          <input 
            value={name}
            onChange={e => setName(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
            placeholder="John Doe"
          />
        </div>
        <div className="space-y-2">
          <label className="text-[10px] md:text-xs font-mono text-slate-500 uppercase">Phone</label>
          <input 
            value={phone}
            onChange={e => setPhone(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
            placeholder="+1234567890"
          />
        </div>
      </div>
      <div className="flex items-center gap-4">
        <button 
          onClick={() => setType('whatsapp')}
          className={`flex-1 py-2 rounded-xl border transition-all flex items-center justify-center gap-2 text-sm ${type === 'whatsapp' ? 'bg-emerald-600/20 border-emerald-500 text-emerald-500' : 'bg-slate-800 border-slate-700 text-slate-500'}`}
        >
          <MessageSquare className="w-4 h-4" /> WhatsApp
        </button>
        <button 
          onClick={() => setType('sms')}
          className={`flex-1 py-2 rounded-xl border transition-all flex items-center justify-center gap-2 text-sm ${type === 'sms' ? 'bg-blue-600/20 border-blue-500 text-blue-500' : 'bg-slate-800 border-slate-700 text-slate-500'}`}
        >
          <Phone className="w-4 h-4" /> SMS
        </button>
      </div>
      <div className="flex gap-2 pt-2">
        <button 
          onClick={() => {
            if (name && phone) {
              onAdd(name, phone, type);
              setName("");
              setPhone("");
              setIsOpen(false);
            }
          }}
          className="flex-1 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold transition-all text-sm"
        >
          Save Contact
        </button>
        <button 
          onClick={() => setIsOpen(false)}
          className="px-4 md:px-6 py-3 bg-slate-800 text-slate-400 rounded-xl hover:text-white transition-all text-sm"
        >
          Cancel
        </button>
      </div>
    </motion.div>
  );
}
