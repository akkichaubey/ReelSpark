'use client';

import { Input } from '@/components/ui/input';
import { updateCaptionSource } from '@/lib/timeline/caption-edits';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { accountCache, ACCOUNT_WORKSPACE_FLUSH_EVENT } from '@/lib/account-cache';
import { syncStorageReferenceInventory } from '@/lib/storage-reference-client';
import { voiceVideoBackgroundUpdates } from '@/lib/caption-maker/voice-video-background';

import { musicTime, normalizeTrimRange } from '@/lib/caption-maker/playback-time';
import { removeReelMedia } from '@/lib/caption-maker/remove-reel-media';
import { readCloudSaveResult } from '@/lib/caption-maker/cloud-save';
import { uploadFileWithProgress } from '@/lib/upload-with-progress';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { TitleSuggestionsButton } from '@/components/TitleSuggestionsDialog';
import { selectTitleTranscript } from '@/lib/title-suggestions';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  CaptionProject,
  CaptionGroup,
  CaptionStyle,
  OutputSettings,
  ImageAsset,
  AudioAsset,
  ImageFitMode,
  ImagePosition,
  TranscriptWord,
  ThumbnailSettings,
  BgMusicTrack,
  TextTransformMode,
} from '@/lib/caption-maker/types';
import { createEmptyCaptionProject, PRESET_BGM_TRACKS } from '@/lib/caption-maker/sample-data';
import { cleanBundledSampleProject } from '@/lib/caption-maker/clean-sample-project';
import { createCaptionProjectFromClip, switchProjectLanguage } from '@/lib/caption-maker/clip-to-reel';
import { validateAndHealReelProject } from '@/lib/caption-maker/pre-flight-validator';
import { AssetUploadSection } from '@/components/caption-maker/AssetUploadSection';
import { CaptionPreview } from '@/components/caption-maker/CaptionPreview';
import { TranscriptEditor } from '@/components/caption-maker/TranscriptEditor';
import { ProfessionalTimeline } from '@/components/caption-maker/ProfessionalTimeline';
import { TimelinePreview } from '@/components/caption-maker/TimelinePreview';
import { ThumbnailPoster, useThumbnailCover } from '@/components/caption-maker/ThumbnailCover';
import { createThumbnailCoverDataUrl, THUMBNAIL_COVER_SECONDS } from '@/lib/caption-maker/thumbnail-cover';
import { commitTimeline, createTimelineTrack, projectTimelineAssets, synchronizeTimelineSources, timelineEnd, type TrackKind, type TimelineAsset } from '@/lib/timeline/model';
import { downloadFileReliably } from '@/lib/download-client';
import { BackgroundMusicPicker } from '@/components/caption-maker/BackgroundMusicPicker';
import { SavedReelActions } from '@/components/saved-reels/SavedReelActions';
import type { SavedReel } from '@/lib/saved-reels/types';
import { saveReel } from '@/lib/saved-reels/client';
import { CaptionStylePanel } from '@/components/caption-maker/CaptionStylePanel';
import { ThumbnailStylePanel, ThumbnailSubTab } from '@/components/caption-maker/ThumbnailStylePanel';
import { ThumbnailPreview } from '@/components/caption-maker/ThumbnailPreview';
import { OutputSettingsPanel } from '@/components/caption-maker/OutputSettingsPanel';
import { ExportModal } from '@/components/caption-maker/ExportModal';
import { KeyboardShortcutsDialog } from '@/components/caption-maker/KeyboardShortcutsDialog';
import { SmartEditorModal } from '@/components/caption-maker/SmartEditorModal';
import { ProjectHistoryModal } from '@/components/caption-maker/ProjectHistoryModal';
import { TimelineMediaPicker } from '@/components/caption-maker/TimelineMediaPicker';
import {
  saveProjectToLocalStorage,
  saveProjectSnapshot,
  getProjectSnapshots,
  detectCrashRecovery,
  ProjectSnapshot,
} from '@/lib/caption-maker/project-storage';
import { groupTranscriptWords } from '@/lib/caption-maker/caption-grouping';
import {
  createDefaultThumbnailSettings,
  renderThumbnailToCanvas,
  getThumbnailDimensions,
} from '@/lib/caption-maker/thumbnail-presets';
import {
  Film,
  Palette,
  Undo2,
  Redo2,
  Save,
  Download,
  RotateCcw,
  Keyboard,
  FileText,
  SlidersHorizontal,
  FolderOpen,
  Check,
  Tv,
  Image as ImageIcon,
  ShieldCheck,
  Shield,
  Loader2,
  AlertCircle,
  History,
  Share2,
  LayoutDashboard,
  Scissors,
  User,
  LogOut,
  ChevronDown,
} from 'lucide-react';
import { useAuthStore } from '@/lib/use-auth-store';
import { AuthModal } from '@/components/AuthModal';
import { DashboardLayout } from '@/components/dashboard/DashboardLayout';
import { SiteLoader } from '@/components/SiteLoader';
import { Suspense } from 'react';

function CaptionMakerPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const savedReelId = searchParams.get('savedReel');
  const [savedReelSession, setSavedReelSession] = useState<SavedReel | null>(null);
  const [savedReelLoadError, setSavedReelLoadError] = useState<string | null>(null);
  const projectLoadSequence = useRef(0);
  const { user, isLoading: authLoading, openAuthModal, checkAuth, logout } = useAuthStore();
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  // Keep existing bookmarks working while presenting Reel Maker as the only
  // public editor route. Query parameters carry over for clip/project links.
  useEffect(() => {
    if (pathname !== '/caption-maker') return;

    const query = searchParams.toString();
    router.replace(`/reel-maker${query ? `?${query}` : ''}`);
  }, [pathname, router, searchParams]);

  // --- Project State & Undo/Redo History ---
  const [project, setProject] = useState<CaptionProject>(() =>
    createEmptyCaptionProject()
  );
  const [history, setHistory] = useState<CaptionProject[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);

  // Audio Playback State
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgMusicRef = useRef<HTMLAudioElement | null>(null);
  const [timelineSeekVersion, setTimelineSeekVersion] = useState(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [audioDuration, setAudioDuration] = useState<number>(0);

  // UI Panels & Tabs
  const [rightTab, setRightTab] = useState<'style' | 'thumbnail' | 'canvas'>('style');
  const [compactPanel, setCompactPanel] = useState<'preview' | 'media' | 'style'>('preview');
  const [trackPanel, setTrackPanel] = useState<TrackKind | null>(null);
  const [trackSettingsTarget, setTrackSettingsTarget] = useState<HTMLDivElement | null>(null);
  const [centerViewMode, setCenterViewMode] = useState<'video' | 'thumbnail'>('video');
  const [thumbnailSubTab, setThumbnailSubTab] = useState<ThumbnailSubTab>('position');

  // Modals & History
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState<boolean>(false);
  const [isSmartEditorOpen, setIsSmartEditorOpen] = useState<boolean>(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState<boolean>(false);
  const [isThumbnailMediaPickerOpen, setIsThumbnailMediaPickerOpen] = useState<boolean>(false);
  const [userMediaLibrary, setUserMediaLibrary] = useState<TimelineAsset[]>([]);

  const fetchUserMediaLibrary = useCallback(async () => {
    try {
      const response = await fetch('/api/caption-maker/media', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (data.success && Array.isArray(data.assets)) {
        setUserMediaLibrary(data.assets);
      }
    } catch (err) {
      console.warn('[User Media Library] Failed to fetch:', err);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!user) {
        if (!cancelled) setUserMediaLibrary([]);
        return;
      }
      try {
        const response = await fetch('/api/caption-maker/media', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled && data.success && Array.isArray(data.assets)) {
          setUserMediaLibrary(data.assets);
        }
      } catch (err) {
        console.warn('[User Media Library] Failed to fetch:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);
  const [autosaveStatus, setAutosaveStatus] = useState<'saved' | 'saving' | 'idle'>('saved');
  const [crashRecoverySnapshot, setCrashRecoverySnapshot] = useState<ProjectSnapshot | null>(null);
  const isInitialMount = useRef<boolean>(true);
  const [cloudSaveState, setCloudSaveState] = useState<'idle' | 'saving' | 'saved' | 'local' | 'error'>('idle');
  const [cloudSaveError, setCloudSaveError] = useState<string | null>(null);
  const cloudSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const cloudAutosaveTimerRef = useRef<number | null>(null);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null);

  // Rendering state
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [renderProgress, setRenderProgress] = useState<number>(0);
  const [renderStatusText, setRenderStatusText] = useState<string>('');
  const [renderResult, setRenderResult] = useState<{
    videoUrl?: string;
    srtUrl?: string;
    error?: string;
    thumbnailMerged?: boolean;
    thumbnailUrl?: string;
  } | null>(null);

  const persistProjectToCloud = useCallback((projectToSave: CaptionProject): Promise<'saved' | 'local'> => {
    // Serialize writes so a slower older save can never replace a newer edit.
    const request = cloudSaveQueueRef.current.then(async () => {
      const response = await fetch('/api/caption-maker/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(projectToSave),
      });
      return readCloudSaveResult(response);
    });
    cloudSaveQueueRef.current = request.then(() => undefined, () => undefined);
    return request;
  }, []);

  // Load project from LocalStorage or dynamically resolve from URL / Server Projects
  const loadProjectFromStorage = useCallback(async () => {
    const loadSequence = ++projectLoadSequence.current;
    const searchParams =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const urlClipId = searchParams?.get('clipId') || null;
    const requestedReelId = searchParams?.get('savedReel');
    if (requestedReelId) {
      setSavedReelSession(null);
      setSavedReelLoadError(null);
      try {
        const response = await fetch(`/api/saved-reels?id=${encodeURIComponent(requestedReelId)}`, { cache: 'no-store' });
        const data = await response.json();
        if (loadSequence !== projectLoadSequence.current) return;
        if (!response.ok || !data.reel) throw new Error(data.error || 'Saved reel unavailable');
        const restored = data.reel.project as CaptionProject;
        setSavedReelSession(data.reel);
        setSavedReelLoadError(null);
        setProject(restored); setHistory([restored]); setHistoryIndex(0);
        setAudioDuration(restored.audio?.duration || restored.image?.duration || 0);
        setCenterViewMode('video');
        setRightTab('style');
      } catch (error) { if (loadSequence === projectLoadSequence.current) setSavedReelLoadError(error instanceof Error ? error.message : 'Could not open saved reel'); }
      return;
    }
    const urlProjectId = searchParams?.get('projectId') || null;
    const urlLang = (searchParams?.get('lang') === 'hi' ? 'hi' : 'en') as 'en' | 'hi';

    let restoredParsed: CaptionProject | null = null;
    try {
      let saved = accountCache.getItem('reel_caption_project_v2');
      if (!saved) {
        saved = accountCache.getItem('reel_caption_project_v1');
      }
      if (saved) {
        const parsed = cleanBundledSampleProject(JSON.parse(saved));
        if (parsed && parsed.captionStyle && parsed.outputSettings) {
          // Strip out default sample image so empty upload card is shown by default
          if (
            parsed.image &&
            (parsed.image.fileName === 'sample-image.jpg' ||
              parsed.image.fileUrl === '/sample-image.jpg' ||
              parsed.image.id === 'default_img')
          ) {
            parsed.image = undefined;
          } else if (parsed.image) {
            if (!parsed.image.fitMode) {
              parsed.image.fitMode = 'cover';
            }
          }
          if (parsed.timeline?.assets) {
            parsed.timeline.assets = parsed.timeline.assets.map((asset: any) => {
              const isVideoFile = /\.(mp4|mov|webm|mkv|avi)$/i.test(asset.fileUrl || '');
              const isImageFile = /\.(png|jpe?g|webp|gif|svg)$/i.test(asset.fileUrl || '');
              if (asset.mediaType === 'audio' && (isVideoFile || isImageFile)) {
                return {
                  ...asset,
                  mediaType: isVideoFile ? 'video' : 'image',
                };
              }
              return asset;
            });
          }
          if (!parsed.audio || parsed.audio.fileUrl === '/sample-audio.mp3') {
            const candidate = parsed.timeline?.assets?.find(
              (a: any) => a.mediaType === 'audio' || (a.mediaType === 'video' && a.hasAudio !== false)
            ) || (parsed.image?.mediaType === 'video' ? parsed.image : undefined);
            if (candidate) {
              const candidateDuration = 'durationMs' in candidate && typeof candidate.durationMs === 'number'
                ? candidate.durationMs / 1000
                : (candidate as { duration?: number }).duration || 30;
              const audioId = candidate.id.startsWith('aud_') ? candidate.id : `aud_${candidate.id}`;
              parsed.audio = {
                id: audioId,
                fileUrl: candidate.fileUrl,
                storagePath: candidate.fileUrl,
                fileName: candidate.fileName || 'Voice Audio',
                fileSize: (candidate as any).fileSize || 0,
                duration: candidateDuration,
                format: 'MP3',
                sourceType: candidate.mediaType === 'video' ? 'video' : 'audio',
                sourceVideo: candidate.mediaType === 'video' ? {
                  id: candidate.id,
                  fileUrl: candidate.fileUrl,
                  fileName: candidate.fileName,
                  fileSize: 0,
                  width: (candidate as any).width || 1080,
                  height: (candidate as any).height || 1920,
                  format: candidate.fileUrl.split('.').pop()?.toUpperCase() || 'MP4',
                  fitMode: (candidate as any).fitMode || 'cover',
                  position: (candidate as any).position || 'center',
                  scale: (candidate as any).scale ?? 100,
                  mediaType: 'video',
                  duration: candidateDuration,
                } : undefined,
              };
            }
          }
          if (!parsed.audio) {
            parsed.transcript = [];
            parsed.captionGroups = [];
            parsed.syncedSegments = undefined;
            parsed.rawTranscriptHindi = undefined;
            parsed.rawTranscriptEnglish = undefined;
            parsed.isAudioSynced = false;
          }

          const oldYellows = ['#FFE600', '#FFD700', '#FDE047', '#FEF08A', '#EAB308', '#FFEB3B', '#F59E0B'];
          const currentImportant = parsed.captionStyle.importantColor?.toUpperCase?.() || '';
          if (!parsed.captionStyle.importantColor || oldYellows.includes(currentImportant)) {
            parsed.captionStyle.importantColor = '#FCD905';
            if (parsed.captionStyle.glowColor && oldYellows.includes(parsed.captionStyle.glowColor.toUpperCase())) {
              parsed.captionStyle.glowColor = '#FCD905';
            }
          }
          if (parsed.captionStyle.textOpacity === undefined || parsed.captionStyle.textOpacity === 0.65) {
            parsed.captionStyle.textOpacity = 1.0;
          }
          if (!parsed.captionStyle.position || parsed.captionStyle.position === 'bottom') {
            parsed.captionStyle.position = 'custom';
          }
          if (parsed.captionStyle.customY === undefined || parsed.captionStyle.customY === 82 || parsed.captionStyle.customY === 75) {
            parsed.captionStyle.customY = 20;
          }
          if (!parsed.captionStyle.textAlign || parsed.captionStyle.textAlign === 'center') {
            parsed.captionStyle.textAlign = 'custom';
          }
          if (parsed.captionStyle.customX === undefined) {
            parsed.captionStyle.customX = 50;
          }
          parsed.captionStyle.showSafeArea = false;
          if (parsed.thumbnailSettings) parsed.thumbnailSettings.showSafeArea = false;
          if (!parsed.captionStyle.fontFamily || parsed.captionStyle.fontFamily.includes('Inter')) {
            parsed.captionStyle.fontFamily = 'Montserrat, sans-serif';
            parsed.captionStyle.fontWeight = 'medium';
            parsed.captionStyle.strokeWidth = 0;
            parsed.captionStyle.animationPreset = 'clean';
            parsed.captionStyle.highlightAnimation = 'color-change';
            parsed.captionStyle.letterSpacing = 3;
            parsed.captionStyle.uppercase = false;
            parsed.captionStyle.zoomScale = 1.0;
            parsed.captionStyle.shadowBlur = 12;
            parsed.captionStyle.shadowOffsetY = 4;
            parsed.captionStyle.backgroundColor = 'transparent';
            parsed.captionStyle.backgroundStyle = 'none';
          }
          if (parsed.captionStyle.strokeWidth === undefined || parsed.captionStyle.strokeWidth === 6 || parsed.captionStyle.strokeWidth === 2) {
            parsed.captionStyle.strokeWidth = 0;
          }
          if (!parsed.captionStyle.textEffect || parsed.captionStyle.textEffect === 'drop-shadow') {
            parsed.captionStyle.textEffect = 'none';
          }
          restoredParsed = parsed;
        }
      }
    } catch (e) {
      console.warn('Failed to restore project from localStorage', e);
    }

    // Manual Save syncs this account's latest Reel Maker project to D1. On a
    // different device there is no local cache, so restore that cloud copy.
    // Prefer a newer local cache to avoid replacing edits that were not saved.
    if (!urlClipId) {
      try {
        const cloudUrl = urlProjectId
          ? `/api/caption-maker/projects?id=${encodeURIComponent(urlProjectId)}`
          : '/api/caption-maker/projects';
        const response = await fetch(cloudUrl, { cache: 'no-store', credentials: 'same-origin' });
        if (response.ok) {
          const data = await response.json();
          const cloudProject = data?.project || (Array.isArray(data?.projects) ? data.projects[0] : null);
          if (data?.enabled && cloudProject && typeof cloudProject.id === 'string') {
            const localUpdatedAt = Date.parse(restoredParsed?.updatedAt || '') || 0;
            const cloudUpdatedAt = Date.parse(cloudProject.updatedAt || '') || 0;
            const requestedProjectMissingLocally = Boolean(urlProjectId && restoredParsed?.id !== urlProjectId);
            if (!restoredParsed || requestedProjectMissingLocally || cloudUpdatedAt > localUpdatedAt) {
              restoredParsed = cleanBundledSampleProject(cloudProject);
            }
          }
        }
      } catch (error) {
        // The local editor remains usable when cloud metadata is temporarily unavailable.
        console.warn('Could not restore Reel Maker project from cloud storage', error);
      }
    }

    if (urlProjectId && restoredParsed?.id !== urlProjectId) restoredParsed = null;

    if (loadSequence !== projectLoadSequence.current) return;
    // If localStorage matches the requested clipId (or no specific clipId is in the URL), apply it immediately
    if (restoredParsed && (!urlClipId || restoredParsed.sourceClipId === urlClipId) && (!urlProjectId || restoredParsed.id === urlProjectId)) {
      if (
        restoredParsed.transcript &&
        restoredParsed.transcript.length > 0 &&
        (!restoredParsed.captionGroups || restoredParsed.captionGroups.length === 0)
      ) {
        restoredParsed.captionGroups = groupTranscriptWords(restoredParsed.transcript, 4);
      }
      try {
        if (!savedReelId) accountCache.setItem('reel_caption_project_v2', JSON.stringify(restoredParsed));
      } catch {}
      if (!restoredParsed.audio || restoredParsed.audio.fileUrl === '/sample-audio.mp3') {
        const candidate = restoredParsed.timeline?.assets.find(
          (a) => a.mediaType === 'audio' || (a.mediaType === 'video' && a.hasAudio !== false)
        ) || (restoredParsed.image?.mediaType === 'video' ? restoredParsed.image : undefined);
        if (candidate) {
          const candidateDuration = 'durationMs' in candidate && typeof candidate.durationMs === 'number'
            ? candidate.durationMs / 1000
            : (candidate as { duration?: number }).duration || 30;
          const audioId = candidate.id.startsWith('aud_') ? candidate.id : `aud_${candidate.id}`;
          restoredParsed.audio = {
            id: audioId,
            fileUrl: candidate.fileUrl,
            storagePath: candidate.fileUrl,
            fileName: candidate.fileName || 'Voice Audio',
            fileSize: (candidate as any).fileSize || 0,
            duration: candidateDuration,
            format: 'MP3',
            sourceType: candidate.mediaType === 'video' ? 'video' : 'audio',
            sourceVideo: candidate.mediaType === 'video' ? {
              id: candidate.id,
              fileUrl: candidate.fileUrl,
              fileName: candidate.fileName,
              fileSize: 0,
              width: (candidate as any).width || 1080,
              height: (candidate as any).height || 1920,
              format: candidate.fileUrl.split('.').pop()?.toUpperCase() || 'MP4',
              fitMode: (candidate as any).fitMode || 'cover',
              position: (candidate as any).position || 'center',
              scale: (candidate as any).scale ?? 100,
              mediaType: 'video',
              duration: candidateDuration,
            } : undefined,
          };
        }
      }
      setProject(restoredParsed);
      setHistory([restoredParsed]);
      setHistoryIndex(0);
      if (restoredParsed.audio?.duration) {
        setAudioDuration(restoredParsed.audio.duration);
      } else {
        setAudioDuration(0);
      }
      const recovery = detectCrashRecovery(restoredParsed);
      if (recovery.hasRecovery && recovery.recoverySnapshot) {
        setCrashRecoverySnapshot(recovery.recoverySnapshot);
      }
      return;
    }

    // Only dynamically fetch from /api/projects when URL explicitly requests a clipId
    if (urlClipId) {
      try {
        const projRes = await fetch('/api/projects');
        const projData = await projRes.json();
        if (projData?.success && Array.isArray(projData.projects) && projData.projects.length > 0) {
          let matchedProj: any = null;
          let matchedCand: any = null;

          for (const p of projData.projects) {
            if (urlProjectId && p.id !== urlProjectId) continue;
            const c = (p.candidates || []).find((cand: any) => cand.id === urlClipId);
            if (c) {
              matchedProj = p;
              matchedCand = c;
              break;
            }
          }

          if (matchedProj && matchedCand) {
            let audioOverride: any = undefined;
            try {
              const clipAudioRes = await fetch(`/api/projects/${matchedProj.id}/clip-audio`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  clipId: matchedCand.id,
                  start: matchedCand.start,
                  end: matchedCand.end,
                }),
              });
              const clipAudioData = await clipAudioRes.json();
              if (clipAudioData?.success && clipAudioData.audioUrl) {
                audioOverride = {
                  audioUrl: clipAudioData.audioUrl,
                  storagePath: clipAudioData.audioPath,
                  duration: clipAudioData.duration,
                  fileSize: clipAudioData.fileSize,
                  syncedSegments: clipAudioData.syncedSegments,
                  rawTranscriptHindi: clipAudioData.rawTranscriptHindi,
                  rawTranscriptEnglish: clipAudioData.rawTranscriptEnglish,
                  titleHindi: clipAudioData.titleHindi,
                  titleEnglish: clipAudioData.titleEnglish,
                  isAudioSynced: clipAudioData.isAudioSynced,
                };
              }
            } catch {}

            const dynamicReelProj = createCaptionProjectFromClip(
              matchedCand,
              matchedProj,
              urlLang,
              audioOverride
            );
            try {
              if (!savedReelId) accountCache.setItem('reel_caption_project_v2', JSON.stringify(dynamicReelProj));
            } catch {}
            if (loadSequence !== projectLoadSequence.current) return;
            setProject(dynamicReelProj);
            setHistory([dynamicReelProj]);
            setHistoryIndex(0);
            if (dynamicReelProj.audio?.duration) {
              setAudioDuration(dynamicReelProj.audio.duration);
            }
            const recovery = detectCrashRecovery(dynamicReelProj);
            if (recovery.hasRecovery && recovery.recoverySnapshot) {
              setCrashRecoverySnapshot(recovery.recoverySnapshot);
            }
            return;
          }
        }
      } catch {}
    }

    const fallbackProj = restoredParsed || createEmptyCaptionProject();
    if (
      fallbackProj.transcript &&
      fallbackProj.transcript.length > 0 &&
      (!fallbackProj.captionGroups || fallbackProj.captionGroups.length === 0)
    ) {
      fallbackProj.captionGroups = groupTranscriptWords(fallbackProj.transcript, 4);
    }
    if (loadSequence !== projectLoadSequence.current) return;
    setProject(fallbackProj);
    setHistory([fallbackProj]);
    setHistoryIndex(0);
    if (fallbackProj.audio?.duration) {
      setAudioDuration(fallbackProj.audio.duration);
    } else {
      setAudioDuration(0);
    }
    if (fallbackProj.transcript && fallbackProj.transcript.length > 0) {
    }
    const recovery = detectCrashRecovery(fallbackProj);
    if (recovery.hasRecovery && recovery.recoverySnapshot) {
      setCrashRecoverySnapshot(recovery.recoverySnapshot);
    }
  }, [savedReelId]);

  // Initialize from LocalStorage / Server and listen for clip updates from Clip Finder
  useEffect(() => {
    // accountCache is keyed by the authenticated user, so wait until the auth
    // check has selected that account before reading its local project cache.
    if (authLoading) return;
    let active = true;
    queueMicrotask(() => { if (active) void loadProjectFromStorage(); });

    const handleReelProjectUpdated = () => {
      if (!savedReelId) loadProjectFromStorage();
    };

    window.addEventListener('reel_project_updated', handleReelProjectUpdated);
    window.addEventListener('storage', handleReelProjectUpdated);
    window.addEventListener('popstate', handleReelProjectUpdated);

    return () => {
      active = false;
      window.removeEventListener('reel_project_updated', handleReelProjectUpdated);
      window.removeEventListener('storage', handleReelProjectUpdated);
      window.removeEventListener('popstate', handleReelProjectUpdated);
    };
  }, [authLoading, loadProjectFromStorage, user?.id, savedReelId]);

  // Switch project transcript between English, Hindi, and Hinglish
  const handleSwitchLanguage = (lang: 'en' | 'hi' | 'hinglish') => {
    if (project.preferredLanguage === lang) return;
    updateProjectWithHistory((prev) => {
      const switched = switchProjectLanguage(prev, lang);
      try {
        if (!savedReelId) accountCache.setItem('reel_caption_project_v2', JSON.stringify(switched));
      } catch {}
      return switched;
    });
  };

  const handleBgMusicChange = (track?: BgMusicTrack) => {
    updateProjectWithHistory((prev) => ({
      ...prev,
      bgMusic: track,
      updatedAt: new Date().toISOString(),
    }));
  };

  // Sync audio duration
  useEffect(() => {
    if (project.audio?.duration) {
      const dur = project.audio.duration;
      setTimeout(() => {
        setAudioDuration(dur);
      }, 0);
    }
  }, [project.audio?.duration]);

  const editingSnapshot = useRef({ project, index: historyIndex });
  useEffect(() => { editingSnapshot.current = { project, index: historyIndex }; }, [project, historyIndex]);

  // Push new state to undo/redo history
  const updateProjectWithHistory = useCallback(
    (updater: (prev: CaptionProject) => CaptionProject, titleOnly = false) => {
      const prev = editingSnapshot.current.project;
      const historyPosition = editingSnapshot.current.index;
      const updated = titleOnly ? updater(prev) : synchronizeTimelineSources(prev, updater(prev));
      if (updated === prev) return;
      const next = !titleOnly && (savedReelId || updated.timeline?.enabled) ? { ...updated, renderedVideoUrl: undefined, renderedVideoPath: undefined, renderedSrtPath: undefined, renderedSrtUrl: undefined } : updated;
      setHistory((prevHist) => {
        const cut = prevHist.slice(0, historyPosition + 1);
        return [...cut, next];
      });
      editingSnapshot.current = { project: next, index: historyPosition + 1 };
      setHistoryIndex(historyPosition + 1);
      setProject(next);
      if (!titleOnly) setRenderResult(null);
    },
    [savedReelId]
  );

  const undo = () => {
    if (historyIndex > 0) {
      const target = history[historyIndex - 1];
      setHistoryIndex(historyIndex - 1);
      audioRef.current?.pause(); bgMusicRef.current?.pause(); setIsPlaying(false);
      setProject(target);
    }
  };

  const redo = () => {
    if (historyIndex < history.length - 1) {
      const target = history[historyIndex + 1];
      setHistoryIndex(historyIndex + 1);
      audioRef.current?.pause(); bgMusicRef.current?.pause(); setIsPlaying(false);
      setProject(target);
    }
  };

  // Audio Playback Sync
  const togglePlay = useCallback(() => {
    if (centerViewMode === 'thumbnail') {
      setCenterViewMode('video');
      setRightTab('style');
    }
    if (project.timeline?.enabled) { setIsPlaying(value => !value); return; }
    if (!audioRef.current) return;
    if (isPlaying) {
      try {
        audioRef.current.pause();
      } catch {}
      if (bgMusicRef.current) {
        try {
          bgMusicRef.current.pause();
        } catch {}
      }
      setIsPlaying(false);
    } else {
      const { start: trimStart, end: trimEnd } = normalizeTrimRange(audioDuration, project.trimRange);

      // Ensure playback starts within trimmed bounds
      if (currentTime < trimStart || (trimEnd > 0 && currentTime >= trimEnd)) {
        audioRef.current.currentTime = trimStart;
        setCurrentTime(trimStart);
      }

      try {
        const p = audioRef.current.play();
        if (p !== undefined) {
          p.catch((e) => {
            if (audioRef.current?.paused) { setIsPlaying(false); bgMusicRef.current?.pause(); }
            if (e?.name !== 'AbortError' && e?.name !== 'NotAllowedError') {
              console.warn('Audio play prevented', e);
            }
          });
        }
      } catch {}
      if (bgMusicRef.current && project.bgMusic?.fileUrl) {
        try {
          const baseBgmVol = project.bgMusic.muted ? 0 : Math.min(1.0, project.bgMusic.volume ?? 0.2);
          bgMusicRef.current.volume = baseBgmVol;
          const offset = project.bgMusic.startOffset ?? 0;
          if (bgMusicRef.current.duration) {
            bgMusicRef.current.currentTime = musicTime(audioRef.current.currentTime, offset, bgMusicRef.current.duration);
          }
          const bgP = bgMusicRef.current.play();
          if (bgP !== undefined) bgP.catch(() => {});
        } catch {}
      }
      setIsPlaying(true);
    }
  }, [isPlaying, project.bgMusic, project.trimRange, project.timeline, currentTime, audioDuration, centerViewMode]);

  // Handle trim range change from timeline drag handles
  const handleTrimChange = useCallback(
    (start: number, end: number) => {
      updateProjectWithHistory((prev) => ({
        ...prev,
        trimRange: { start, end },
        updatedAt: new Date().toISOString(),
      }));
    },
    [updateProjectWithHistory]
  );

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {}
      }
      if (bgMusicRef.current) {
        try {
          bgMusicRef.current.pause();
        } catch {}
      }
    };
  }, []);

  // Sync voice element volume when project setting changes
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = project.voiceMuted ? 0 : Math.min(1.0, project.voiceVolume ?? 1.0);
    }
  }, [project.voiceVolume, project.voiceMuted]);

  const handleSeek = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(Number.isFinite(time) ? time : 0, project.timeline?.enabled ? timelineEnd(project.timeline) / 1000 : audioDuration));
      if (project.timeline?.enabled) { setTimelineSeekVersion(value => value + 1); setCurrentTime(clamped); return; }
      setCurrentTime(clamped);
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
      if (bgMusicRef.current && bgMusicRef.current.duration) {
        const offset = project.bgMusic?.startOffset ?? 0;
        bgMusicRef.current.currentTime = musicTime(clamped, offset, bgMusicRef.current.duration);
      }
    },
    [audioDuration, project.bgMusic, project.timeline]
  );

  // 60fps playhead sync using requestAnimationFrame with live Auto-Ducking and Trim boundary looping
  useEffect(() => {
    if (!isPlaying || project.timeline?.enabled) return;
    let rafId: number | null = null;
    const tick = () => {
      if (audioRef.current && !audioRef.current.paused) {
        const cur = audioRef.current.currentTime;
        setCurrentTime(cur);

        // Trim boundary enforcement: loop back or pause when reaching trimEnd
        if (project.trimRange && project.trimRange.end > 0 && cur >= project.trimRange.end) {
          const { start } = normalizeTrimRange(audioDuration, project.trimRange);
          audioRef.current.currentTime = start;
          setCurrentTime(start);
          if (bgMusicRef.current && Number.isFinite(bgMusicRef.current.duration)) {
            bgMusicRef.current.currentTime = musicTime(start, project.bgMusic?.startOffset ?? 0, bgMusicRef.current.duration);
          }
        }

        // Live Auto-Ducking in browser preview (VN & Instagram Style)
        if (bgMusicRef.current && project.bgMusic?.fileUrl) {
          const baseVol = project.bgMusic.muted ? 0 : Math.min(1.0, project.bgMusic.volume ?? 0.2);
          if (project.bgMusic.autoDucking !== false && project.transcript && project.transcript.length > 0) {
            const isSpeaking = project.transcript.some(
              (w) => cur >= Math.max(0, w.start - 0.1) && cur <= w.end + 0.15
            );
            bgMusicRef.current.volume = isSpeaking ? baseVol * 0.32 : baseVol;
          } else {
            bgMusicRef.current.volume = baseVol;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [isPlaying, project.bgMusic, project.transcript, project.trimRange, project.timeline?.enabled, audioDuration]);

  // Audio element events
  const handleAudioTimeUpdate = () => {
    if (project.timeline?.enabled) return;
    if (audioRef.current) {
      const cur = audioRef.current.currentTime;
      setCurrentTime(cur);
      if (project.trimRange && project.trimRange.end > 0 && cur >= project.trimRange.end) {
        const { start } = normalizeTrimRange(audioDuration, project.trimRange);
        audioRef.current.currentTime = start;
        setCurrentTime(start);
        if (bgMusicRef.current && Number.isFinite(bgMusicRef.current.duration)) {
          bgMusicRef.current.currentTime = musicTime(start, project.bgMusic?.startOffset ?? 0, bgMusicRef.current.duration);
        }
      }
    }
  };

  const handleAudioEnded = () => {
    if (project.timeline?.enabled) return;
    setIsPlaying(false);
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }
    if (bgMusicRef.current) {
      bgMusicRef.current.pause();
      bgMusicRef.current.currentTime = 0;
    }
  };

  useEffect(() => {
    if (bgMusicRef.current && project.bgMusic) {
      bgMusicRef.current.volume = Math.max(0, Math.min(1, project.bgMusic.volume ?? 0.2));
    }
  }, [project.bgMusic?.volume]);

  useEffect(() => {
    if (!project.bgMusic && bgMusicRef.current) {
      bgMusicRef.current.pause();
      bgMusicRef.current.currentTime = 0;
    }
  }, [project.bgMusic]);

  // Keep the fast local recovery save, then sync completed edits to the account
  // so the same project opens on another device after the user signs in.
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    if (savedReelId) return;
    const statusTimer = window.setTimeout(() => {
      setAutosaveStatus('saving');
      setCloudSaveState('idle');
      setCloudSaveError(null);
    }, 0);
    const localTimer = window.setTimeout(() => {
      saveProjectToLocalStorage(project);
      setAutosaveStatus('saved');
    }, 1200);
    const hasUserContent = Boolean(
      project.image || project.mediaAssets?.length ||
      (project.audio?.fileUrl && project.audio.fileUrl !== '/sample-audio.mp3') ||
      project.transcript.length || project.title !== 'Untitled Reel'
    );
    if (!user?.id || !hasUserContent) {
      return () => { window.clearTimeout(statusTimer); window.clearTimeout(localTimer); };
    }
    const cloudTimer = window.setTimeout(() => {
      setCloudSaveState('saving');
      void persistProjectToCloud(project)
        .then(result => {
          setCloudSaveError(null);
          setCloudSaveState(result);
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : 'Cloud sync failed. Project is saved on this device only.';
          console.error('Reel Maker cloud autosave failed:', error);
          setCloudSaveError(message);
          setCloudSaveState('error');
        });
    }, 6000);
    cloudAutosaveTimerRef.current = cloudTimer;
    return () => {
      window.clearTimeout(statusTimer);
      window.clearTimeout(localTimer);
      window.clearTimeout(cloudTimer);
      if (cloudAutosaveTimerRef.current === cloudTimer) cloudAutosaveTimerRef.current = null;
    };
  }, [persistProjectToCloud, project, user?.id, savedReelId]);

  // The project itself lives in the user's browser cache. Keep a server-side
  // inventory of every asset reachable from the current project, undo history,
  // and saved snapshots so storage maintenance never guesses from file age.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const snapshots = getProjectSnapshots().map((snapshot) => snapshot.project);
      void syncStorageReferenceInventory('caption-maker', [project, ...history, ...snapshots]);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [history, project]);

  // Save project to localStorage and generate manual snapshot
  useEffect(() => {
    const flush = () => {
      if (savedReelId) return;
      if (saveProjectToLocalStorage(project)) setAutosaveStatus('saved');
    };
    const onVisibilityChange = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener(ACCOUNT_WORKSPACE_FLUSH_EVENT, flush);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener(ACCOUNT_WORKSPACE_FLUSH_EVENT, flush);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [project, savedReelId]);

  const handleSaveProject = async () => {
    if (savedReelId) {
      if (!savedReelSession) return;
      setCloudSaveState('saving');
      try { const reel = await saveReel(project, { id: savedReelSession.id, revision: savedReelSession.revision }); setSavedReelSession(reel); setProject(previous => previous === project ? reel.project : previous); setCloudSaveState('saved'); }
      catch (error) { setCloudSaveError(error instanceof Error ? error.message : 'Reel save failed'); setCloudSaveState('error'); }
      return;
    }
    if (cloudAutosaveTimerRef.current !== null) {
      window.clearTimeout(cloudAutosaveTimerRef.current);
      cloudAutosaveTimerRef.current = null;
    }
    setCloudSaveState('saving');
    setCloudSaveError(null);
    try {
      saveProjectToLocalStorage(project);
      saveProjectSnapshot(project, 'Manual Save');
      const result = await persistProjectToCloud(project);
      setAutosaveStatus('saved');
      setCloudSaveState(result);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Cloud save failed. This project remains saved locally.';
      console.error('Reel Maker cloud save failed:', e);
      setCloudSaveState('error');
      setCloudSaveError(message);
    }
  };

  // Restore project from version snapshot
  const handleRestoreProject = (restored: CaptionProject) => {
    setProject(restored);
    setHistory([restored]);
    setHistoryIndex(0);
    if (restored.audio?.duration) {
      setAudioDuration(restored.audio.duration);
    }
    if (!savedReelId) saveProjectToLocalStorage(restored);
    setCrashRecoverySnapshot(null);
  };

  // Duplicate current project into a fresh working project
  const handleDuplicateProject = (duplicated: CaptionProject) => {
    setProject(duplicated);
    setHistory([duplicated]);
    setHistoryIndex(0);
    if (duplicated.audio?.duration) {
      setAudioDuration(duplicated.audio.duration);
    }
    if (!savedReelId) saveProjectToLocalStorage(duplicated);
  };

  const handleCompleteReset = () => {
    const message = savedReelId
      ? 'Completely reset this reel? This will clear all tracks, video, audio, and captions, and start a fresh new reel.'
      : 'Completely reset this reel and clear all tracks, video, audio, and captions? Any unsaved edits will be lost.';
    if (!window.confirm(message)) return;

    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {}
    }
    if (bgMusicRef.current) {
      try {
        bgMusicRef.current.pause();
        bgMusicRef.current.currentTime = 0;
      } catch {}
    }

    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    const fresh = createEmptyCaptionProject();
    fresh.timeline = {
      version: 1,
      enabled: false,
      fps: fresh.outputSettings.fps || 30,
      tracks: [{ ...createTimelineTrack('video', 'Main video'), id: 'track_video' }],
      clips: [],
      assets: [],
      markers: [],
      captionSources: {},
    };
    setTrackPanel(null);
    setSavedReelSession(null);
    setProject(fresh);
    setHistory([fresh]);
    setHistoryIndex(0);
    setCurrentTime(0);
    setAudioDuration(0);
    setIsPlaying(false);
    setCenterViewMode('video');
    setRightTab('style');
    setRenderResult(null);
    setTranscriptionError(null);
    setCrashRecoverySnapshot(null);
    setTimelineSeekVersion((v) => v + 1);

    try {
      accountCache.setItem('reel_caption_project_v2', JSON.stringify(fresh));
      accountCache.removeItem('reel_caption_project_v1');
    } catch {}

    if (savedReelId) {
      router.push('/reel-maker');
    }
  };

  const handleResetProject = handleCompleteReset;

  // Keyboard Shortcuts handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if user is typing in input or textarea
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleSeek(currentTime - 1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleSeek(currentTime + 1);
      } else if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setIsExportOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveProject();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, handleSeek, currentTime, undo, redo]);

  // Asset Upload Handlers
  const handleImageUploaded = (image: ImageAsset) => {
    updateProjectWithHistory((prev) => {
      const normalizedImage: ImageAsset = {
        ...image,
        fitMode: image.fitMode || 'cover',
        position: image.position || 'center',
        scale: image.scale ?? 100,
      };
      return {
        ...prev,
        image: normalizedImage,
        mediaAssets: [...new Map([
          ...(prev.mediaAssets || []).map((asset) => [asset.id, asset] as const),
          ...(prev.image ? [[prev.image.id, prev.image] as const] : []),
          [normalizedImage.id, normalizedImage] as const,
        ]).values()],
        thumbnailSettings: prev.thumbnailSettings
          ? { ...prev.thumbnailSettings, customBgUrl: normalizedImage.fileUrl }
          : undefined,
        updatedAt: new Date().toISOString(),
      };
    });
    fetchUserMediaLibrary();
  };

  const initialThumbAspect: '9:16' | '4:5' | '1:1' | '16:9' = useMemo(() => {
    const asp = project.outputSettings?.aspectRatio;
    if (asp === '16:9' || asp === '1:1' || asp === '4:5' || asp === '9:16') {
      return asp;
    }
    const preset = project.outputSettings?.preset;
    if (preset === 'instagram-portrait') return '4:5';
    if (preset === 'instagram-square') return '1:1';
    if (preset === 'youtube-landscape') return '16:9';
    return '9:16';
  }, [project.outputSettings?.aspectRatio, project.outputSettings?.preset]);

  const currentThumbSettings = useMemo(() => {
    if (project.thumbnailSettings) {
      const isBadgeExplicitlyDisabled = project.thumbnailSettings.badgeEnabled !== true;
      const badgePaddingX = project.thumbnailSettings.badgePaddingX ?? 18;
      const badgePaddingY = project.thumbnailSettings.badgePaddingY ?? 9;
      return {
        ...project.thumbnailSettings,
        badgeText: isBadgeExplicitlyDisabled
          ? (project.thumbnailSettings.badgeText || '')
          : (project.thumbnailSettings.badgeText || "DON'T MISS"),
        badgeEnabled: !isBadgeExplicitlyDisabled,
        badgeFontSize: project.thumbnailSettings.badgeFontSize ?? 26,
        badgeFontWeight: project.thumbnailSettings.badgeFontWeight || '800',
        badgePaddingX,
        badgePaddingY,
        badgeLetterSpacing: project.thumbnailSettings.badgeLetterSpacing ?? 1,
        aspectRatio: initialThumbAspect,
        safeZoneOverrides: project.thumbnailSettings.safeZoneOverrides || project.captionStyle?.safeZoneOverrides,
      };
    }

    const firstCaptionPhrase = project.captionGroups?.[0]?.words
      ?.map((w) => w.text)
      .join(' ')
      .trim();
    const resolvedTitle =
      project.title && project.title !== 'Untitled Reel'
        ? project.title
        : firstCaptionPhrase || 'CREATE VIRAL REELS IN SECONDS';

    const defaults = createDefaultThumbnailSettings(
      resolvedTitle,
      initialThumbAspect,
      'custom',
      27,
      project.captionStyle?.fontFamily || 'Montserrat',
      project.captionStyle?.importantColor || '#FCD905'
    );

    return {
      ...defaults,
      showSafeArea: project.captionStyle?.showSafeArea ?? false,
      safeZoneOverrides: project.captionStyle?.safeZoneOverrides,
    };
  }, [
    project.thumbnailSettings,
    project.title,
    project.captionGroups,
    project.captionStyle?.position,
    project.captionStyle?.customY,
    project.captionStyle?.fontFamily,
    project.captionStyle?.importantColor,
    project.captionStyle?.showSafeArea,
    project.captionStyle?.safeZoneOverrides,
    initialThumbAspect,
  ]);

  const titleSourceKey = useMemo(
    () => JSON.stringify([project.id, project.sourceClipId, project.trimRange, project.transcript]),
    [project.id, project.sourceClipId, project.trimRange, project.transcript],
  );
  const getTitleSource = () => selectTitleTranscript(project.transcript, project.trimRange?.start ?? 0, project.trimRange?.end ?? Infinity);

  const handleChangeThumbnailSettings = (newSettings: ThumbnailSettings) => {
    updateProjectWithHistory((prev) => {
      // Sync safe-zone platform/overrides to captionStyle so video reel view stays synchronized
      const currentStyle = prev.captionStyle;
      const syncedStyle: CaptionStyle = newSettings.safeZoneOverrides
        ? {
            ...currentStyle,
            showSafeArea: newSettings.showSafeArea === true,
            safeZoneOverrides: {
              ...currentStyle.safeZoneOverrides,
              ...newSettings.safeZoneOverrides,
            },
          }
        : currentStyle;

      return {
        ...prev,
        captionStyle: syncedStyle,
        thumbnailSettings: newSettings,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const allImageAssets: ImageAsset[] = useMemo(() => {
    const isImg = (item: { mediaType?: string; fileUrl?: string; fileName?: string }) => {
      if (item.mediaType === 'image') return true;
      if (item.mediaType === 'video') return false;
      const url = item.fileUrl || item.fileName || '';
      return /\.(jpe?g|png|webp|svg|gif|avif|bmp|ico|tiff?|heic)$/i.test(url);
    };
    const map = new Map<string, ImageAsset>();
    for (const a of project.mediaAssets || []) {
      if (isImg(a)) map.set(a.fileUrl || a.id, a);
    }
    for (const a of project.timeline?.assets || []) {
      if (isImg(a)) {
        map.set(a.fileUrl || a.id, {
          id: a.id,
          fileName: (a as any).fileName || (a as any).name || 'Image',
          fileUrl: a.fileUrl,
          fileSize: 0,
          width: 1080,
          height: 1920,
          format: 'png',
          mediaType: 'image',
          fitMode: 'cover',
          position: 'center',
          scale: 100,
        });
      }
    }
    if (project.image && isImg(project.image)) {
      map.set(project.image.fileUrl || project.image.id, project.image);
    }
    for (const a of userMediaLibrary) {
      if (isImg(a)) {
        if (!map.has(a.fileUrl || a.id)) {
          map.set(a.fileUrl || a.id, {
            id: a.id,
            fileName: a.fileName || 'Image',
            fileUrl: a.fileUrl,
            fileSize: 0,
            width: a.width || 1080,
            height: a.height || 1920,
            format: 'png',
            mediaType: 'image',
            fitMode: a.fitMode || 'cover',
            position: a.position || 'center',
            scale: a.scale ?? 100,
          });
        }
      }
    }
    return Array.from(map.values());
  }, [project.mediaAssets, project.timeline?.assets, project.image, userMediaLibrary]);

  const thumbnailCover = useThumbnailCover(project, currentThumbSettings);
  const handleEditThumbnailCover = () => {
    updateProjectWithHistory(previous => ({ ...previous, thumbnailCover: { enabled: true },
      thumbnailSettings: { ...(previous.thumbnailSettings || currentThumbSettings),
        ...(previous.thumbnailCover?.customBgUrl ? { customBgUrl: previous.thumbnailCover.customBgUrl } : {}) },
      updatedAt: new Date().toISOString() }));
    setCompactPanel('style'); setRightTab('thumbnail'); setCenterViewMode('thumbnail');
  };

  const handleDownloadThumbnail = async (format: 'png' | 'jpeg') => {
    try {
      const ext = format === 'jpeg' ? 'jpg' : 'png';
      const dataUrl = await createThumbnailCoverDataUrl(project, currentThumbSettings, format);

      const a = document.createElement('a');
      a.href = dataUrl;
      const cleanTitle = (currentThumbSettings.title || 'reel_thumbnail')
        .replace(/[^a-z0-9]/gi, '_')
        .toLowerCase()
        .substring(0, 30);
      a.download = `${cleanTitle}_cover.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (e) {
      console.error('Failed to download thumbnail:', e);
    }
  };

  const handleApplyThumbnailAsReelImage = async () => {
    try {
      const canvas = document.createElement('canvas');
      let bgImg: HTMLImageElement | null = null;
      const sourceUrl = currentThumbSettings.customBgUrl || project.image?.fileUrl;
      if (sourceUrl) {
        bgImg = await new Promise<HTMLImageElement | null>((res) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => res(img);
          img.onerror = () => res(null);
          img.src = sourceUrl;
        });
      }

      await renderThumbnailToCanvas(canvas, currentThumbSettings, bgImg, project.image);
      const dataUrl = canvas.toDataURL('image/png', 0.95);
      const { width, height } = getThumbnailDimensions(currentThumbSettings.aspectRatio);

      const newImageAsset: ImageAsset = {
        id: `thumb-${Date.now()}`,
        fileUrl: dataUrl,
        fileName: `${(currentThumbSettings.title || 'cover').substring(0, 20)}.png`,
        fileSize: Math.round(dataUrl.length * 0.75),
        width,
        height,
        format: 'png',
        fitMode: 'cover',
        position: 'center',
        scale: 100,
        mediaType: 'image',
      };

      handleImageUploaded(newImageAsset);
    } catch (e) {
      console.error('Failed to apply thumbnail as reel image:', e);
    }
  };

  const handleApplyThumbnailCover = (imageAsset: ImageAsset) => {
    handleImageUploaded(imageAsset);
  };

  const handleSaveThumbnailSettings = (thumbnailSettings: ThumbnailSettings) => {
    updateProjectWithHistory((prev) => ({
      ...prev,
      thumbnailSettings,
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleUploadThumbnailMedia = async (file: File) => {
    if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif)$/i.test(file.name)) return;
    try {
      const data = await uploadFileWithProgress<{
        success?: boolean;
        error?: string;
        asset?: ImageAsset;
      }>('/api/caption-maker/upload', file, () => {}, 'image');
      if (data.success && data.asset) {
        handleImageUploaded(data.asset);
      }
    } catch (e) {
      console.error('Thumbnail media upload error:', e);
    }
  };

  const isTranscribingRef = useRef(false);

  const syncAudioWithTranscript = useCallback(
    async (targetProj: CaptionProject, silent = false): Promise<CaptionProject | null> => {
      let resolvedAudio = targetProj.audio;
      if (!resolvedAudio || resolvedAudio.fileUrl === '/sample-audio.mp3') {
        const candidate = targetProj.timeline?.assets.find(
          (a) => a.mediaType === 'audio' || (a.mediaType === 'video' && a.hasAudio !== false)
        ) || (targetProj.image?.mediaType === 'video' ? targetProj.image : undefined);
        if (candidate) {
          const candidateDuration = 'durationMs' in candidate && typeof candidate.durationMs === 'number'
            ? candidate.durationMs / 1000
            : (candidate as { duration?: number }).duration || 30;
          const audioId = candidate.id.startsWith('aud_') ? candidate.id : `aud_${candidate.id}`;
          resolvedAudio = {
            id: audioId,
            fileUrl: candidate.fileUrl,
            storagePath: candidate.fileUrl,
            fileName: candidate.fileName || 'Voice Audio',
            fileSize: (candidate as any).fileSize || 0,
            duration: candidateDuration,
            format: 'MP3',
            sourceType: candidate.mediaType === 'video' ? 'video' : 'audio',
            sourceVideo: candidate.mediaType === 'video' ? {
              id: candidate.id,
              fileUrl: candidate.fileUrl,
              fileName: candidate.fileName,
              fileSize: 0,
              width: (candidate as any).width || 1080,
              height: (candidate as any).height || 1920,
              format: candidate.fileUrl.split('.').pop()?.toUpperCase() || 'MP4',
              fitMode: (candidate as any).fitMode || 'cover',
              position: (candidate as any).position || 'center',
              scale: (candidate as any).scale ?? 100,
              mediaType: 'video',
              duration: candidateDuration,
            } : undefined,
          };
          targetProj = { ...targetProj, audio: resolvedAudio };
        }
      }
      if (!resolvedAudio || isTranscribingRef.current) {
        if (!silent && !resolvedAudio) {
          alert('Please upload a video or audio file first before generating AI captions.');
        }
        return null;
      }
      isTranscribingRef.current = true;
      setIsTranscribing(true);
      setTranscriptionError(null);
      try {
        const isSampleQuote = (t?: string) =>
          Boolean(
            t &&
              (t.includes('Zindagi mein kabhi HAAR') ||
                t.includes('ज़िंदगी में कभी हार') ||
                t.includes('girte wahi hain jo'))
          );

        const isCustomAudio = resolvedAudio.fileUrl !== '/sample-audio.mp3';

        const res = await fetch('/api/caption-maker/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storagePath: resolvedAudio.storagePath,
            fileUrl: resolvedAudio.fileUrl,
            preferredLanguage: targetProj.preferredLanguage || 'en',
            clipId: targetProj.sourceClipId,
            audioTitle: resolvedAudio.fileName || targetProj.title,
            forceRefresh: true,
            fallbackHint: {
              textHindi: isCustomAudio && isSampleQuote(targetProj.rawTranscriptHindi) ? undefined : targetProj.rawTranscriptHindi,
              textEnglish: isCustomAudio && isSampleQuote(targetProj.rawTranscriptEnglish) ? undefined : targetProj.rawTranscriptEnglish,
              titleHindi: isSampleQuote(targetProj.title) ? undefined : targetProj.title,
              titleEnglish: isSampleQuote(targetProj.title) ? undefined : targetProj.title,
            },
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setTranscriptionError(data.error || 'Failed to transcribe audio. Please retry.');
          return null;
        }

        const lang = targetProj.preferredLanguage || 'en';
        const resolvedTitle =
          lang === 'hi'
            ? data.titleHindi || targetProj.title
            : data.titleEnglish || targetProj.title;

        let autoMatchedBgm = targetProj.bgMusic;
        if (!autoMatchedBgm && data.audioAnalysis?.recommendedBgmId) {
          const found = PRESET_BGM_TRACKS.find((t) => t.id === data.audioAnalysis.recommendedBgmId);
          if (found) {
            autoMatchedBgm = {
              ...found,
              volume: data.audioAnalysis.suggestedBgmVolume ?? 0.2,
            };
          }
        }

        const preValidated: CaptionProject = {
          ...targetProj,
          audio: resolvedAudio,
          title: resolvedTitle,
          transcript: data.transcript,
          captionGroups: data.captionGroups,
          syncedSegments: data.syncedSegments || targetProj.syncedSegments,
          rawTranscriptHindi: data.rawTranscriptHindi || targetProj.rawTranscriptHindi,
          rawTranscriptEnglish: data.rawTranscriptEnglish || targetProj.rawTranscriptEnglish,
          isAudioSynced: true,
          syncVersion: data.wordTimingSource === 'model-word-level' ? 5 : 4,
          wordTimingSource: data.wordTimingSource || 'phrase-estimated',
          wordTimingLanguage: data.wordTimingLanguage,
          bgMusic: autoMatchedBgm,
          sfxCues: data.sfxCues || targetProj.sfxCues || [],
          autoSfxEnabled: targetProj.autoSfxEnabled !== false,
          audioAnalysis: data.audioAnalysis || targetProj.audioAnalysis || null,
          fillerSegments: data.fillerSegments || targetProj.fillerSegments || [],
          speaker1Color: targetProj.speaker1Color || '#FFFFFF',
          speaker2Color: targetProj.speaker2Color || '#06B6D4',
          updatedAt: new Date().toISOString(),
        };

        const healed = validateAndHealReelProject(
          preValidated,
          resolvedAudio.duration || audioDuration
        ).healedProject;

        const synchronized = synchronizeTimelineSources(targetProj, healed);

        if (resolvedAudio?.duration) {
          setAudioDuration(resolvedAudio.duration);
        }

        setProject(synchronized);
        try {
          if (!savedReelId) accountCache.setItem('reel_caption_project_v2', JSON.stringify(synchronized));
        } catch {}
        setHistory((prevHist) => [...prevHist.slice(0, historyIndex + 1), synchronized]);
        setHistoryIndex((prevIdx) => prevIdx + 1);
        return synchronized;
      } catch (err: any) {
        setTranscriptionError(err.message || 'Failed to re-analyze audio. Please retry.');
        setProject((current) => ({ ...current, isAudioSynced: false }));
        if (!silent) {
          console.error('Audio transcription error:', err);
        } else {
          console.warn('Auto audio sync failed:', err);
        }
        return null;
      } finally {
        isTranscribingRef.current = false;
        setIsTranscribing(false);
      }
    },
    [historyIndex, audioDuration, savedReelId]
  );

  // AI Smart Silence & Filler Trimmer ("AI Jump-Cutter")
  const [isTrimmingFillers, setIsTrimmingFillers] = useState<boolean>(false);

  const handleTrimFillers = async () => {
    if (!project.audio || !project.fillerSegments || project.fillerSegments.length === 0) return;
    setIsTrimmingFillers(true);
    try {
      const res = await fetch('/api/caption-maker/trim-fillers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storagePath: project.audio.storagePath,
          fileUrl: project.audio.fileUrl,
          fillerSegments: project.fillerSegments,
          transcript: project.transcript,
          syncedSegments: project.syncedSegments,
          sfxCues: project.sfxCues,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to trim filler words');
      }

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }

      const updatedProj: CaptionProject = {
        ...project,
        audio: {
          ...project.audio,
          fileUrl: data.audioUrl,
          storagePath: data.storagePath,
          duration: data.duration,
        },
        transcript: data.transcript,
        captionGroups: data.captionGroups,
        syncedSegments: data.syncedSegments,
        sfxCues: data.sfxCues,
        fillerSegments: [],
        updatedAt: new Date().toISOString(),
      };

      setAudioDuration(data.duration);
      updateProjectWithHistory(() => updatedProj);
      handleSeek(0);
    } catch (err: any) {
      console.error('Failed to trim fillers:', err);
      alert(`Jump-cut error: ${err.message || 'Failed to trim fillers'}`);
    } finally {
      setIsTrimmingFillers(false);
    }
  };

  const handleAudioUploaded = (audio: AudioAsset, useVideoAsBackground = false) => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {}
    }
    setIsPlaying(false);
    setCurrentTime(0);

    const isDifferentAudio = project.audio?.fileUrl !== audio.fileUrl;
    const nextProject: CaptionProject = {
      ...project,
      ...voiceVideoBackgroundUpdates(project, audio, useVideoAsBackground),
      audio,
      transcript: isDifferentAudio ? [] : project.transcript,
      captionGroups: isDifferentAudio ? [] : project.captionGroups,
      syncedSegments: isDifferentAudio ? undefined : project.syncedSegments,
      rawTranscriptHindi: isDifferentAudio ? undefined : project.rawTranscriptHindi,
      rawTranscriptEnglish: isDifferentAudio ? undefined : project.rawTranscriptEnglish,
      isAudioSynced: false,
      syncVersion: undefined,
      updatedAt: new Date().toISOString(),
    };

    setProject(nextProject);
    fetchUserMediaLibrary();
    if (isDifferentAudio) {
      setHistory([nextProject]);
      setHistoryIndex(0);
    } else {
      setHistory((prev) => [...prev.slice(0, historyIndex + 1), nextProject]);
      setHistoryIndex((prev) => prev + 1);
    }

    try {
      if (!savedReelId) accountCache.setItem('reel_caption_project_v2', JSON.stringify(nextProject));
    } catch {}

    setAudioDuration(audio.duration);
    handleSeek(0);

    // Automatically switch to Transcript tab and trigger AI analysis & caption synchronization
    syncAudioWithTranscript(nextProject, false);
  };

  const handleAudioRemoved = () => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {}
    }
    if (bgMusicRef.current) {
      try {
        bgMusicRef.current.pause();
        bgMusicRef.current.currentTime = 0;
      } catch {}
    }
    setIsPlaying(false);
    setCurrentTime(0);
    setAudioDuration(0);

    // Strip any lingering ?clipId=... or ?projectId=... from the URL
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    const clearedProject: CaptionProject = {
      ...project,
      title: 'Untitled Reel',
      audio: undefined,
      transcript: [],
      captionGroups: [],
      syncedSegments: undefined,
      rawTranscriptHindi: undefined,
      rawTranscriptEnglish: undefined,
      thumbnailSettings: undefined,
      sourceClipId: undefined,
      isAudioSynced: false,
      syncVersion: undefined,
      updatedAt: new Date().toISOString(),
    };

    setProject(clearedProject);
    // "not show history": completely clear the history stack so undo/redo does NOT show or resurrect old transcript
    setHistory([clearedProject]);
    setHistoryIndex(0);

    // Switch view back to main video reel mode and assets tab
    setCenterViewMode('video');
    setRightTab('style');

    try {
      if (!savedReelId) accountCache.setItem('reel_caption_project_v2', JSON.stringify(clearedProject));
      accountCache.removeItem('reel_caption_project_v1');
    } catch (e) {
      console.warn('Failed to update storage on audio removal:', e);
    }
  };

  const handleClearAllTranscript = () => {
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    const clearedTranscriptProject: CaptionProject = {
      ...project,
      title: 'Untitled Reel',
      transcript: [],
      captionGroups: [],
      syncedSegments: undefined,
      rawTranscriptHindi: undefined,
      rawTranscriptEnglish: undefined,
      thumbnailSettings: undefined,
      sourceClipId: undefined,
      isAudioSynced: false,
      syncVersion: undefined,
      updatedAt: new Date().toISOString(),
    };

    setProject(clearedTranscriptProject);
    setHistory([clearedTranscriptProject]);
    setHistoryIndex(0);
    setCenterViewMode('video');
    setRightTab('style');

    try {
      if (!savedReelId) accountCache.setItem('reel_caption_project_v2', JSON.stringify(clearedTranscriptProject));
    } catch {}
  };

  const handleFitModeChange = (mode: ImageFitMode) => {
    if (!project.image) return;
    updateProjectWithHistory((prev) => {
      const image = prev.image
        ? { ...prev.image, fitMode: mode, position: prev.image.position || 'bottom-left', scale: prev.image.scale ?? 100 }
        : undefined;
      return {
        ...prev,
        image,
        mediaAssets: image
          ? [...new Map([...(prev.mediaAssets || []), image].map((asset) => [asset.id, asset] as const)).values()]
          : prev.mediaAssets,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleImagePositionChange = (position: ImagePosition) => {
    if (!project.image) return;
    updateProjectWithHistory((prev) => {
      const image = prev.image ? { ...prev.image, position } : undefined;
      return {
        ...prev,
        image,
        mediaAssets: image
          ? [...new Map([...(prev.mediaAssets || []), image].map((asset) => [asset.id, asset] as const)).values()]
          : prev.mediaAssets,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleImageScaleChange = (scale: number) => {
    if (!project.image) return;
    updateProjectWithHistory((prev) => {
      const image = prev.image ? { ...prev.image, scale } : undefined;
      return {
        ...prev,
        image,
        mediaAssets: image
          ? [...new Map([...(prev.mediaAssets || []), image].map((asset) => [asset.id, asset] as const)).values()]
          : prev.mediaAssets,
        updatedAt: new Date().toISOString(),
      };
    });
  };


  const handleTranscribe = async () => {
    await syncAudioWithTranscript(project, false);
  };

  // Keep existing v4 projects intact; only sync projects with no valid acoustic sync version.
  useEffect(() => {
    if (
      !savedReelId &&
      (!project.timeline?.enabled || project.transcript.length === 0) &&
      project.audio?.fileUrl &&
      project.audio.fileUrl !== '/sample-audio.mp3' &&
      (!project.isAudioSynced || ![4, 5].includes(project.syncVersion || 0) || project.transcript.length === 0) &&
      !isTranscribing
    ) {
      let active = true;
      queueMicrotask(() => { if (active) void syncAudioWithTranscript(project, true); });
      return () => { active = false; };
    }
  }, [savedReelId, project.id, project.audio?.fileUrl, project.isAudioSynced, project.syncVersion, project.transcript.length, project.timeline?.enabled]);

  const handleUpdateGroups = (groups: CaptionGroup[]) => {
    // Flatten words
    const flattenedWords = groups.flatMap((g) => g.words);
    updateProjectWithHistory((prev) => ({
      ...prev,
      captionGroups: groups,
      transcript: flattenedWords,
      updatedAt: new Date().toISOString(),
    }));
  };

  const isSafeAreaOn = project.captionStyle?.showSafeArea === true;

  const handleToggleSafeArea = () => {
    const nextState = !isSafeAreaOn;
    updateProjectWithHistory((prev) => {
      const currentThumb = prev.thumbnailSettings || currentThumbSettings;
      return {
        ...prev,
        captionStyle: {
          ...prev.captionStyle,
          showSafeArea: nextState,
        },
        thumbnailSettings: {
          ...currentThumb,
          showSafeArea: nextState,
        },
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleChangeStyle = (style: CaptionStyle) => {
    updateProjectWithHistory((prev) => {
      // Sync safe-zone platform/overrides to thumbnailSettings so thumbnail view stays synchronized
      const currentThumb = prev.thumbnailSettings || currentThumbSettings;
      const syncedThumb: ThumbnailSettings = {
        ...currentThumb,
        showSafeArea: style.showSafeArea,
        safeZoneOverrides: style.safeZoneOverrides
          ? {
              ...currentThumb.safeZoneOverrides,
              ...style.safeZoneOverrides,
            }
          : currentThumb.safeZoneOverrides,
      };

      return {
        ...prev,
        captionStyle: style,
        thumbnailSettings: syncedThumb,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleChangeOutput = (outputSettings: OutputSettings) => {
    updateProjectWithHistory((prev) => {
      const asp = outputSettings.aspectRatio;
      const targetAspect: '9:16' | '4:5' | '1:1' | '16:9' =
        asp === '16:9' || asp === '1:1' || asp === '4:5' || asp === '9:16'
          ? asp
          : '9:16';

      const currentThumb = prev.thumbnailSettings || currentThumbSettings;
      const presetPlatform = outputSettings.preset;

      return {
        ...prev,
        outputSettings,
        timeline: prev.timeline ? { ...prev.timeline, fps: outputSettings.fps } : undefined,
        renderedVideoUrl: undefined,
        captionStyle: {
          ...prev.captionStyle,
          safeZoneOverrides: {
            ...prev.captionStyle.safeZoneOverrides,
            platform: presetPlatform,
          },
        },
        thumbnailSettings: {
          ...currentThumb,
          aspectRatio: targetAspect,
          safeZoneOverrides: {
            ...currentThumb.safeZoneOverrides,
            platform: presetPlatform,
          },
        },
        updatedAt: new Date().toISOString(),
      };
    });
  };

  // Video Render Trigger (Remotion + GSAP or FFmpeg) with mandatory Pre-Render AI Sync & Quality Gate
  const handleStartRender = async (
    engine: 'remotion' | 'ffmpeg' = 'remotion',
    options?: {
      mergeThumbnail?: boolean;
      thumbnailMergeMode?: 'intro_and_poster' | 'intro_hook' | 'poster_only';
      thumbnailIntroDuration?: number;
    }
  ) => {
    if (!project.audio && !project.timeline?.enabled) {
      alert('Please upload an audio file before rendering.');
      return;
    }

    setIsRendering(true);
    setRenderProgress(2);
    setRenderResult(null);

    let activeProj = project;

    // Mandatory Pre-Render Check 1: Ensure audio & text are 100% acoustic-synced before spending time rendering
    if (
      !savedReelId &&
      !activeProj.timeline?.enabled &&
      activeProj.audio?.fileUrl &&
      activeProj.audio.fileUrl !== '/sample-audio.mp3' &&
      (!activeProj.isAudioSynced || ![4, 5].includes(activeProj.syncVersion || 0))
    ) {
      setRenderStatusText('Pre-Render Check: Locking audio waveform & caption timestamps...');
      const synced = await syncAudioWithTranscript(activeProj, true);
      if (synced) {
        activeProj = synced;
      }
    }

    // Mandatory Pre-Render Check 2: Validate & auto-heal word timestamps, overlaps, and pause boundaries
    const preFlight = activeProj.timeline?.enabled ? { ready: timelineEnd(activeProj.timeline) > 0, checks: [], autoFixedCount: 0, healedProject: activeProj } : validateAndHealReelProject(activeProj, audioDuration);
    if (!preFlight.ready) {
      setIsRendering(false);
      const errDetail = preFlight.checks.find((c) => c.status === 'error')?.detail || 'Project validation failed.';
      setRenderResult({ error: `Pre-Render Check Failed: ${errDetail}` });
      return;
    }
    if (preFlight.autoFixedCount > 0) {
      activeProj = preFlight.healedProject;
      setProject(activeProj);
    }

    setRenderProgress(5);
    setRenderStatusText(
      engine === 'remotion'
        ? 'Verified! Bundling Remotion React composition & GSAP typography...'
        : 'Verified! Initializing FFmpeg rendering pipeline...'
    );

    // Auto-generate or resolve thumbnail data URL if mergeThumbnail is enabled
    let thumbnailDataUrl = activeProj.thumbnailUrl?.startsWith('data:image/') ? activeProj.thumbnailUrl : undefined;
    const shouldMerge = options?.mergeThumbnail ?? project.thumbnailCover?.enabled ?? true;

    if (shouldMerge && activeProj.thumbnailCover) {
      try { thumbnailDataUrl = await createThumbnailCoverDataUrl(activeProj, currentThumbSettings); }
      catch (error) {
        setIsRendering(false);
        setRenderResult({ error: error instanceof Error ? error.message : 'Thumbnail generation failed.' });
        return;
      }
    }

    if (shouldMerge && !thumbnailDataUrl && typeof window !== 'undefined') {
      try {
        const { renderThumbnailToCanvas, createDefaultThumbnailSettings } = await import(
          '@/lib/caption-maker/thumbnail-presets'
        );
        const canvas = document.createElement('canvas');
        const aspect = (activeProj.outputSettings?.aspectRatio === '4:5'
          ? '4:5'
          : activeProj.outputSettings?.aspectRatio === '1:1'
          ? '1:1'
          : activeProj.outputSettings?.aspectRatio === '16:9'
          ? '16:9'
          : '9:16') as '9:16' | '4:5' | '1:1' | '16:9';

        const thumbSettings =
          activeProj.thumbnailSettings ||
          createDefaultThumbnailSettings(activeProj.title, aspect);

        let bgImg: HTMLImageElement | null = null;
        if (activeProj.image?.fileUrl) {
          bgImg = await new Promise<HTMLImageElement | null>((res) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => res(img);
            img.onerror = () => res(null);
            img.src = activeProj.image!.fileUrl;
          });
        }

        await renderThumbnailToCanvas(canvas, thumbSettings, bgImg, activeProj.image);
        thumbnailDataUrl = canvas.toDataURL('image/png', 0.95);
      } catch (e) {
        console.warn('Could not auto-generate thumbnail before render:', e);
      }
    }

    const payload = {
      timelineProject: activeProj.timeline?.enabled ? activeProj : undefined,
      projectId: activeProj.id,
      projectTitle: activeProj.title,
      image: activeProj.image,
      imageUrl: activeProj.image?.fileUrl,
      imagePath: activeProj.image?.storagePath,
      imageFitMode: activeProj.image?.fitMode || 'cover',
      imagePosition: activeProj.image?.position || 'center',
      audio: activeProj.audio,
      audioUrl: activeProj.audio?.fileUrl,
      audioPath: activeProj.audio?.storagePath,
      voiceVolume: activeProj.voiceVolume ?? 1.0,
      voiceMuted: activeProj.voiceMuted ?? false,
      studioDenoise: activeProj.studioDenoise ?? false,
      transcript: activeProj.transcript,
      captionStyle: activeProj.captionStyle,
      captionGroups: activeProj.captionGroups,
      bgMusic: activeProj.bgMusic,
      preferredLanguage: activeProj.preferredLanguage,
      sfxCues: activeProj.sfxCues,
      autoSfxEnabled: activeProj.autoSfxEnabled !== false,
      speaker1Color: activeProj.speaker1Color,
      speaker2Color: activeProj.speaker2Color,
      outputSettings: activeProj.outputSettings,
      trimRange: activeProj.trimRange,
      thumbnailDataUrl,
      mergeThumbnail: shouldMerge,
      thumbnailMergeMode: options?.thumbnailMergeMode || 'intro_and_poster',
      thumbnailIntroDuration: options?.thumbnailIntroDuration ?? THUMBNAIL_COVER_SECONDS,
    };

    try {
      if (engine === 'remotion' || activeProj.timeline?.enabled) {
        const response = await fetch(activeProj.timeline?.enabled ? '/api/caption-maker/timeline-render' : '/api/caption-maker/render-remotion?stream=true', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify(payload),
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({ error: 'Remotion render failed' }));
          throw new Error(errData.error || 'Remotion server render failed');
        }

        const reader = response.body?.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        if (!reader) {
          throw new Error('Streaming response body is unavailable');
        }

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const messages = buffer.split('\n\n');
          buffer = messages.pop() || '';

          for (const msg of messages) {
            if (msg.startsWith('data: ')) {
              try {
                const event = JSON.parse(msg.slice(6));
                if (event.type === 'progress') {
                  setRenderProgress(event.progress);
                  setRenderStatusText(
                    `Rendering GSAP typography frames... ${event.progress}%`
                  );
                } else if (event.type === 'complete') {
                  setRenderProgress(100);
                  setRenderStatusText('Remotion video rendering completed! Starting download...');
                  setRenderResult({
                    videoUrl: event.videoUrl,
                    srtUrl: event.srtUrl,
                    thumbnailMerged: event.thumbnailMerged ?? shouldMerge,
                    thumbnailUrl: event.thumbnailUrl || payload.thumbnailDataUrl || project.thumbnailUrl,
                  });
                  updateProjectWithHistory((prev) => ({
                    ...prev,
                    renderedVideoUrl: event.videoUrl,
                    renderedVideoPath: event.videoPath,
                    renderedSrtPath: event.srtPath,
                  }));
                  // Auto-download video immediately upon process completion!
                  const safeFilename = `${(activeProj.title || project.title || 'reel').replace(/[^a-zA-Z0-9_-]/g, '_')}_final.mp4`;
                  void downloadFileReliably(event.videoUrl, safeFilename).then(() => {
                    setRenderStatusText('Remotion video rendered and downloaded successfully!');
                  });
                  return;
                } else if (event.type === 'error') {
                  throw new Error(event.error || 'Rendering pipeline error');
                }
              } catch (parseErr: any) {
                if (msg.includes('"type":"error"')) throw parseErr;
              }
            }
          }
        }
      } else {
        setRenderProgress(25);
        setRenderStatusText('Compositing ASS word-level animations & styles...');

        const response = await fetch('/api/caption-maker/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        setRenderProgress(70);
        setRenderStatusText('FFmpeg encoding H.264 video with AAC audio...');

        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.error || 'FFmpeg rendering failed on the server.');
        }

        setRenderProgress(100);
        setRenderStatusText('FFmpeg rendering finished! Starting download...');
        setRenderResult({
          videoUrl: data.videoUrl,
          srtUrl: data.srtUrl,
          thumbnailMerged: data.thumbnailMerged ?? shouldMerge,
          thumbnailUrl: data.thumbnailUrl || payload.thumbnailDataUrl || project.thumbnailUrl,
        });

        updateProjectWithHistory((prev) => ({
          ...prev,
          renderedVideoUrl: data.videoUrl,
          renderedVideoPath: data.videoPath,
          renderedSrtPath: data.srtPath,
        }));

        // Auto-download video immediately upon process completion!
        const safeFilename = `${(activeProj.title || project.title || 'reel').replace(/[^a-zA-Z0-9_-]/g, '_')}_final.mp4`;
        void downloadFileReliably(data.videoUrl, safeFilename).then(() => {
          setRenderStatusText('FFmpeg video rendered and downloaded successfully!');
        });
      }
    } catch (err) {
      console.error('Render error:', err);
      setRenderResult({
        error:
          err instanceof Error
            ? err.message
            : 'Unknown error occurred during rendering.',
      });
    } finally {
      setIsRendering(false);
    }
  };

  if (!authLoading && !user) {
    return (
      <div className="min-h-screen bg-zinc-950 flex flex-col text-white font-sans">
        <header className="h-14 border-b border-zinc-800 bg-zinc-900/90 px-4 sm:px-6 flex items-center justify-between shrink-0 z-30 sticky top-0 backdrop-blur-md">
          <Link href="/" className="flex items-center gap-2 hover:opacity-90 transition-opacity">
            <div className="w-8 h-8 rounded-lg bg-amber-400 flex items-center justify-center text-black font-black shadow-md shadow-amber-400/20">
              <Film className="w-4 h-4 fill-black" />
            </div>
            <div>
              <span className="font-bold text-sm tracking-tight text-white flex items-center gap-1.5">
                AI Reel Maker
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/30">
                  Pro Studio
                </span>
              </span>
            </div>
          </Link>
          <div className="flex items-center gap-2"><ThemeToggle /><Button variant="authGate"
            onClick={() => openAuthModal('login')}
          >
            Sign In / Register
          </Button></div>
        </header>

        <main className="flex-1 flex flex-col items-center justify-center p-8 text-center relative overflow-hidden">
          <div className="max-w-md space-y-4 relative z-10">
            <div className="w-12 h-12 rounded-2xl bg-amber-400/10 border border-amber-400/20 text-amber-400 flex items-center justify-center mx-auto shadow-lg shadow-amber-400/5">
              <Film className="w-6 h-6" />
            </div>
            <h2 className="text-2xl font-bold">Sign In to Use AI Reel Maker</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Please sign in or create an account to start editing animated captions, generating thumbnails, and rendering video reels.
            </p>
            <div className="pt-2">
              <Button
                onClick={() => openAuthModal('login')}
                className="w-full py-3 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs cursor-pointer shadow-lg shadow-white/10 transition-all hover:scale-[1.01] active:scale-[0.99]"
              >
                Sign In to Continue
              </Button>
            </div>
          </div>
        </main>
        <AuthModal />
      </div>
    );
  }

  if (savedReelId && !savedReelSession) return <DashboardLayout title="Saved Reel"><div className="p-6" role={savedReelLoadError ? 'alert' : 'status'}>{savedReelLoadError || 'Loading saved reel…'} <Link href="/saved-reels" className="text-amber-400">Return to Saved Reels</Link></div></DashboardLayout>;

  const renderAssetControls = (section: 'media' | 'voice', allowVideo: boolean = true) => (
    <AssetUploadSection
      section={section}
      allowVideo={allowVideo}
      image={project.image}
      mediaAssets={allowVideo === false ? allImageAssets : (project.mediaAssets || (project.image ? [project.image] : []))}
      onOpenMediaPicker={allowVideo === false ? () => setIsThumbnailMediaPickerOpen(true) : undefined}
      audio={project.audio}
      onImageChange={(img) => {
        if (img) handleImageUploaded(img);
        else {
          updateProjectWithHistory((prev) => ({
            ...prev,
            image: undefined,
            thumbnailSettings: prev.thumbnailSettings
              ? { ...prev.thumbnailSettings, customBgUrl: undefined }
              : undefined,
            updatedAt: new Date().toISOString(),
          }));
        }
      }}
      onAudioChange={(aud, useVideoAsBackground) => {
        if (aud) handleAudioUploaded(aud, useVideoAsBackground);
        else {
          handleAudioRemoved();
        }
      }}
      onTranscribe={handleTranscribe}
      isTranscribing={isTranscribing}
      onFitModeChange={handleFitModeChange}
      onPositionChange={handleImagePositionChange}
      onScaleChange={handleImageScaleChange}
      preferredLanguage={project.preferredLanguage || 'en'}
      onLanguageChange={handleSwitchLanguage}
      voiceVolume={project.voiceVolume ?? 1.0}
      voiceMuted={project.voiceMuted ?? false}
      studioDenoise={project.studioDenoise ?? false}
      onVoiceVolumeChange={(val) => {
        updateProjectWithHistory((prev) => ({
          ...prev,
          voiceVolume: val,
          updatedAt: new Date().toISOString(),
        }));
      }}
      onVoiceMutedChange={(muted) => {
        updateProjectWithHistory((prev) => ({
          ...prev,
          voiceMuted: muted,
          updatedAt: new Date().toISOString(),
        }));
      }}
      onStudioDenoiseChange={(denoise) => {
        updateProjectWithHistory((prev) => ({
          ...prev,
          studioDenoise: denoise,
          updatedAt: new Date().toISOString(),
        }));
      }}
      audioAnalysis={project.audioAnalysis}
      sfxCues={project.sfxCues}
      autoSfxEnabled={project.autoSfxEnabled !== false}
      onAutoSfxEnabledChange={(enabled) => {
        updateProjectWithHistory((prev) => ({
          ...prev,
          autoSfxEnabled: enabled,
          updatedAt: new Date().toISOString(),
        }));
      }}
      fillerSegments={project.fillerSegments}
      onTrimFillers={handleTrimFillers}
      isTrimmingFillers={isTrimmingFillers}
      onOpenSmartEditor={() => setIsSmartEditorOpen(true)}
      speaker1Color={project.speaker1Color || '#FFFFFF'}
      speaker2Color={project.speaker2Color || '#06B6D4'}
      onSpeaker1ColorChange={(col) => {
        updateProjectWithHistory((prev) => ({
          ...prev,
          speaker1Color: col,
          updatedAt: new Date().toISOString(),
        }));
      }}
      onSpeaker2ColorChange={(col) => {
        updateProjectWithHistory((prev) => ({
          ...prev,
          speaker2Color: col,
          updatedAt: new Date().toISOString(),
        }));
      }}
    />
  );

  const isThumbnailActive = centerViewMode === 'thumbnail' || rightTab === 'thumbnail';

  return (
    <DashboardLayout
      title="AI Reel Maker"
      subtitle={project.title}
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Reel Maker' },
        { label: project.title },
      ]}
      contentFullWidth
    >
      <div className="flex flex-col h-full bg-zinc-950 text-zinc-100 overflow-hidden font-sans">
        {/* Audio Engine element */}
        <audio
          ref={audioRef}
          src={project.timeline?.enabled ? undefined : project.audio?.fileUrl || undefined}
          onTimeUpdate={handleAudioTimeUpdate}
          onEnded={handleAudioEnded}
          onLoadedMetadata={(e) => {
            if (!project.audio) return;
            const d = (e.target as HTMLAudioElement).duration;
            if (d && !isNaN(d) && isFinite(d) && d > 0) {
              const rounded = Number(d.toFixed(2));
              setAudioDuration(rounded);
              setProject((prev) =>
                prev.audio && Math.abs((prev.audio.duration || 0) - rounded) > 0.1
                  ? {
                      ...prev,
                      audio: {
                        ...prev.audio,
                        duration: rounded,
                      },
                    }
                  : prev
              );
            }
          }}
          preload="auto"
        />

        {/* Background Music Engine element */}
        {project.bgMusic?.fileUrl && (
          <audio
            ref={bgMusicRef}
            src={project.timeline?.enabled ? undefined : project.bgMusic.fileUrl}
            loop
            preload="auto"
            className="hidden"
          />
        )}

        {/* Crash Recovery Notification Banner */}
        {crashRecoverySnapshot && (
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 flex items-center justify-between text-xs text-amber-200 z-40 relative">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>Auto-Recovery Found:</strong> An unsaved snapshot from{' '}
                {new Date(crashRecoverySnapshot.timestamp).toLocaleTimeString()} ({crashRecoverySnapshot.wordCount} words) was found.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                onClick={() => handleRestoreProject(crashRecoverySnapshot.project)}
                className="px-2.5 py-1 bg-amber-400 text-black font-semibold rounded hover:bg-amber-300 transition-colors shadow-sm cursor-pointer"
              >
                Restore Session
              </Button>
              <Button
                type="button"
                onClick={() => setCrashRecoverySnapshot(null)}
                className="px-2 py-1 bg-zinc-800 text-zinc-400 hover:text-white rounded transition-colors cursor-pointer"
              >
                Dismiss
              </Button>
            </div>
          </div>
        )}

        {/* Caption Studio Workspace Toolbar */}
        <div className="min-h-12 border-b border-zinc-800 bg-zinc-900/60 px-3 py-2 flex flex-wrap items-center justify-between shrink-0 z-20 gap-2">
          {/* Project Name Editable & Language Switcher */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Input
              type="text"
              value={project.title}
              onChange={(e) =>
                updateProjectWithHistory((prev) => ({
                  ...prev,
                  title: e.target.value,
                }))
              }
              className="bg-zinc-950 hover:bg-zinc-800 focus:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 focus:border-amber-400 px-2.5 py-1 rounded-lg text-xs font-semibold text-zinc-200 focus:outline-none transition-all w-48 truncate"
              placeholder="Project title..."
            />

            {/* Multilingual Language Switcher Toggle (English / Hindi / Hinglish) */}
            <TitleSuggestionsButton
              sourceKey={titleSourceKey}
              source={getTitleSource}
              applyLabel="Apply reel title"
              onApply={title => updateProjectWithHistory(previous => previous.id === project.id && previous.title !== title ? { ...previous, title } : previous, true)}
            />
            <div className="flex max-w-full flex-wrap items-center rounded-lg border border-zinc-700/60 bg-zinc-800/90 p-0.5 text-xs">
              <Button
                type="button"
                onClick={() => handleSwitchLanguage('en')}
                className={`px-2 py-0.5 rounded font-medium transition-all cursor-pointer ${
                  project.preferredLanguage === 'en'
                    ? 'bg-amber-400 text-black shadow-sm font-semibold'
                    : 'text-zinc-400 hover:text-white'
                }`}
                title="Show English captions"
              >
                English
              </Button>
              <Button
                type="button"
                onClick={() => handleSwitchLanguage('hi')}
                className={`px-2 py-0.5 rounded font-medium transition-all cursor-pointer ${
                  project.preferredLanguage === 'hi'
                    ? 'bg-amber-400 text-black shadow-sm font-semibold'
                    : 'text-zinc-400 hover:text-white'
                }`}
                title="Show Hindi captions"
              >
                हिन्दी
              </Button>
              <Button
                type="button"
                onClick={() => handleSwitchLanguage('hinglish')}
                className={`px-2 py-0.5 rounded font-medium transition-all cursor-pointer ${
                  project.preferredLanguage === 'hinglish'
                    ? 'bg-amber-400 text-black shadow-sm font-semibold'
                    : 'text-zinc-400 hover:text-white'
                }`}
                title="Show Hinglish captions (Roman Hindi)"
              >
                Hinglish
              </Button>
              {project.preferredLanguage === 'hinglish' && (
                <Select
                  value={project.captionStyle.textTransform ?? (project.captionStyle.uppercase ? 'uppercase' : 'none')}
                  onValueChange={(value: TextTransformMode) => updateProjectWithHistory(previous => ({
                    ...previous,
                    captionStyle: {
                      ...previous.captionStyle,
                      textTransform: value,
                      uppercase: value === 'uppercase',
                    },
                    updatedAt: new Date().toISOString(),
                  }))}
                >
                  <SelectTrigger aria-label="Caption Case" className="ml-1 h-6 w-auto! gap-1! rounded-md! px-1.5! py-0!">
                    <span className="text-zinc-400">Case</span>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start">
                    <SelectItem value="none">Original</SelectItem>
                    <SelectItem value="lowercase">lowercase</SelectItem>
                    <SelectItem value="uppercase">UPPERCASE</SelectItem>
                    <SelectItem value="title">Capitalize Each Word</SelectItem>
                    <SelectItem value="sentence">Sentence case</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Word timing quality badge */}
            {(() => {
              const exactWordCount = project.transcript.filter((word) => word.timingSource === 'model-word-level').length;
              const wordTimingCoverage = project.transcript.length
                ? Math.round((exactWordCount / project.transcript.length) * 100)
                : 0;
              const hasStrongWordTiming = wordTimingCoverage >= 85;
              return (
            <Button
              type="button"
              onClick={handleTranscribe}
              disabled={isTranscribing}
              title={hasStrongWordTiming
                ? 'Most visible caption words use speech-recognizer word timestamps. Click to sync again.'
                : 'Current captions use phrase-based timing estimates. Click to request accurate word-level timing.'}
              className={`hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                isTranscribing
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : hasStrongWordTiming
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-amber-500/10 border-amber-500/35 text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              {isTranscribing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>Verifying Audio Sync...</span>
                </>
              ) : (
                <>
                  {hasStrongWordTiming
                    ? <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    : <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />}
                  <span>
                    {hasStrongWordTiming
                      ? `Word Sync ${wordTimingCoverage}%`
                      : exactWordCount > 0
                        ? `Word Sync ${wordTimingCoverage}% · Verify`
                        : project.isAudioSynced
                          ? 'Estimated Sync · Verify'
                          : 'Verify Audio Sync'}
                  </span>
                </>
              )}
            </Button>
              );
            })()}
          </div>

          {/* Action Controls (Undo, Redo, Save, Render, Shortcuts) */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Undo / Redo */}
            <div className="flex items-center bg-zinc-800/80 rounded-lg p-0.5 border border-zinc-700/60">
              <Button
                onClick={undo}
                disabled={historyIndex <= 0}
                title="Undo (Ctrl+Z)"
                className="p-1 rounded hover:bg-zinc-700 text-zinc-300 disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </Button>
              <Button
                onClick={redo}
                disabled={historyIndex >= history.length - 1}
                title="Redo (Ctrl+Shift+Z)"
                className="p-1 rounded hover:bg-zinc-700 text-zinc-300 disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </Button>
            </div>

            {/* Reset */}
            <Button
              onClick={handleResetProject}
              title="Reset Project"
              className="p-1.5 rounded-lg bg-zinc-800/80 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </Button>

            {/* Project history, snapshots and portable project files */}
            <Button type="button" aria-label="Project history and snapshots"
              title="Project history, snapshots and JSON import/export"
              onClick={() => setIsHistoryModalOpen(true)}
              className="p-1.5 rounded-lg bg-zinc-800/80 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-colors cursor-pointer">
              <FolderOpen className="w-3.5 h-3.5" />
            </Button>
            {/* Safe Mode Toggle Button in Header */}
            <Button
              type="button"
              onClick={handleToggleSafeArea}
              title={
                isSafeAreaOn
                  ? 'Safe Mode guides are ON (Overlaying 9:16 safe zones). Click to hide.'
                  : 'Safe Mode guides are OFF. Click to show.'
              }
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all cursor-pointer shadow-sm active:scale-95 ${
                isSafeAreaOn
                  ? 'bg-sky-500/20 border-sky-500/50 text-sky-300 hover:bg-sky-500/30 shadow-sky-500/10'
                  : 'bg-zinc-800/80 border-zinc-700/60 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
              }`}
            >
              <Shield className={`w-3.5 h-3.5 ${isSafeAreaOn ? 'text-sky-400' : 'text-zinc-500'}`} />
              <span>Safe Mode: {isSafeAreaOn ? 'ON' : 'OFF'}</span>
            </Button>

            {/* Autosave Status Indicator */}
            <div className="hidden lg:flex items-center gap-1.5 px-2 py-1 rounded-md bg-zinc-800/60 border border-zinc-700/50 text-[11px] text-zinc-400">
              <span
                className={`w-2 h-2 rounded-full transition-colors ${
                  cloudSaveState === 'saving' || autosaveStatus === 'saving'
                    ? 'bg-amber-400 animate-pulse'
                    : cloudSaveState === 'error'
                      ? 'bg-red-400'
                      : 'bg-emerald-400'
                }`}
              />
              <span>
                {cloudSaveState === 'saving'
                  ? 'Syncing...'
                  : cloudSaveState === 'saved'
                    ? 'Cloud Synced'
                    : cloudSaveState === 'error'
                      ? 'Local only'
                      : cloudSaveState === 'local' ? 'Saved on this device' : savedReelId ? 'Explicit reel save' : autosaveStatus === 'saving' ? 'Saving locally...' : 'Local autosave'}
              </span>
            </div>

            {/* Save */}
            {!savedReelId && <Button
              onClick={handleSaveProject}
              disabled={cloudSaveState === 'saving'}
              aria-label={cloudSaveState === 'local' ? 'Save on this device; cloud storage is disabled' : cloudSaveState === 'error' ? `Saved locally only. ${cloudSaveError || ''}` : cloudSaveState === 'saved' ? 'Project saved to your account' : 'Save project to your account'}
              title={cloudSaveState === 'local' ? 'Cloud storage is disabled. Your draft is saved on this device. Use Save Reel to keep an independent copy on this server.' : cloudSaveState === 'error' ? cloudSaveError || 'Cloud save failed; project remains on this device.' : cloudSaveState === 'saved' ? 'Project is saved to your account and can be opened on another device' : 'Save project to your account so it can be opened on another device'}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold transition-all cursor-pointer disabled:cursor-wait disabled:opacity-70 ${
                cloudSaveState === 'error'
                  ? 'bg-red-950/60 border-red-500/60 text-red-200'
                  : cloudSaveState === 'saved'
                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                  : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-200'
              }`}
            >
              {cloudSaveState === 'saving' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span className="hidden sm:inline">Syncing</span>
                </>
              ) : cloudSaveState === 'error' ? (
                <>
                  <AlertCircle className="w-3.5 h-3.5 text-red-300" />
                  <span className="hidden sm:inline">Local only</span>
                </>
              ) : cloudSaveState === 'local' ? (
                <><Save className="w-3.5 h-3.5" /><span>Saved locally</span></>
              ) : cloudSaveState === 'saved' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Cloud Saved</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Save</span>
                </>
              )}
            </Button>}

            {/* Platform & Canvas Setting Trigger */}
            <Button
              onClick={() => {
                setCompactPanel('style');
                if (rightTab === 'canvas') {
                  setRightTab('style');
                } else {
                  setRightTab('canvas');
                }
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all shadow-sm active:scale-95 cursor-pointer ${
                rightTab === 'canvas'
                  ? 'bg-amber-400 text-black border-amber-400 font-bold shadow-md shadow-amber-400/20'
                  : 'border-zinc-700/60 bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300'
              }`}
              title="Target Platform Preset, Aspect Ratio & Canvas Resolution"
            >
              <Tv className={`w-3.5 h-3.5 ${rightTab === 'canvas' ? 'text-black' : 'text-amber-400'}`} />
              <span className="hidden sm:inline">Canvas</span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.2 rounded border ${
                  rightTab === 'canvas'
                    ? 'bg-black/20 text-black border-black/30'
                    : 'bg-zinc-950 text-amber-300 border-zinc-800'
                }`}
              >
                {project.outputSettings.aspectRatio}
              </span>
            </Button>

            {/* Complete Reset Reel Button */}
            <Button
              type="button"
              onClick={handleCompleteReset}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-300 hover:text-red-200 text-xs font-semibold transition-all shadow-sm active:scale-95 cursor-pointer"
              title="Reset Reel (clears all media, timeline tracks, and captions to start fresh)"
            >
              <RotateCcw className="w-3.5 h-3.5 text-red-400" />
              <span>Reset Reel</span>
            </Button>

            {/* Render / Export Modal Trigger */}
            <Button
              onClick={() => setIsExportOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-1 bg-amber-400 hover:bg-amber-300 text-black font-bold rounded-lg text-xs shadow-md shadow-amber-400/10 active:scale-95 transition-all cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Render Reel</span>
            </Button>
          </div>
        </div>

      {/* Main 3-Column Studio Editor Workspace */}
      <div className="flex shrink-0 gap-1 border-b border-zinc-800 p-1.5 text-xs xl:hidden" role="tablist" aria-label="Editor panel">
        {([{ id: 'preview', label: 'Preview' }, { id: 'media', label: trackPanel ? 'Track settings' : isThumbnailActive ? 'Cover Settings' : 'Transcript' }, { id: 'style', label: 'Styles & Cover' }] as const).map(panel => <Button key={panel.id} role="tab" aria-selected={compactPanel === panel.id} onClick={() => setCompactPanel(panel.id)} className={`flex-1 rounded-lg px-2 py-2 ${compactPanel === panel.id ? 'bg-amber-400 font-bold text-black' : 'bg-zinc-900 text-zinc-300'}`}>{panel.label}</Button>)}
      </div>
      <div className="flex-1 flex flex-col xl:flex-row overflow-hidden min-h-0">
        {/* LEFT COLUMN: Transcript / Thumbnail Cover Settings */}
        <section className={`${compactPanel === 'media' ? 'flex' : 'hidden'} xl:flex w-full xl:w-72 2xl:w-96 flex-1 xl:flex-none flex-col border-r border-zinc-800 bg-zinc-950 shrink-0 min-h-0`}>
          {trackPanel ? (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/60 p-3 text-xs">
                <h2 className="font-semibold text-white">
                  {trackPanel === 'video' ? 'Background Video / Image' : trackPanel === 'audio' ? 'Spoken Audio / Voice' : trackPanel === 'music' ? 'Background Music' : 'Track settings'}
                </h2>
                <Button type="button" className="text-amber-300" onClick={() => setTrackPanel(null)}>Close</Button>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                <div ref={setTrackSettingsTarget} />
                {trackPanel === 'video' && renderAssetControls('media')}
                {trackPanel === 'audio' && renderAssetControls('voice')}
                {trackPanel === 'music' && <BackgroundMusicPicker bgMusic={project.bgMusic} audioAnalysis={project.audioAnalysis} onBgMusicChange={handleBgMusicChange} />}
              </div>
            </>
          ) : isThumbnailActive ? (
            <>
              <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/60 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-white">
                  <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                  <span>Thumbnail Cover Settings</span>
                </div>
                <span className="text-[10px] font-medium text-amber-300/80 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full">
                  {project.image ? 'Image Loaded' : 'No Image'}
                </span>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                {renderAssetControls('media', false)}
              </div>
            </>
          ) : (
            <>
          <h2 className="flex items-center justify-center gap-1.5 border-b border-zinc-800 bg-zinc-900/60 p-3 text-xs font-semibold text-white">
              <FileText className="w-3.5 h-3.5 text-amber-400" />
              Transcript &amp; Captions
              {project.captionGroups.length > 0 && (
                <span className="text-[10px] bg-amber-500/20 text-amber-300 px-1.5 rounded-full font-mono">
                  {project.captionGroups.length}
                </span>
              )}
          </h2>

          {transcriptionError && (
            <div role="alert" className="m-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <p>{transcriptionError}</p>
              <Button type="button" disabled={isTranscribing || !project.audio}
                onClick={() => void syncAudioWithTranscript(project)}
                className="mt-2 rounded bg-amber-400 px-3 py-1 font-semibold text-black disabled:opacity-50">
                {isTranscribing ? 'Retrying speech recognition…' : 'Retry transcription'}
              </Button>
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
              <div className="h-full min-h-0">
                <TranscriptEditor
                  groups={
                    project.captionGroups && project.captionGroups.length > 0
                      ? project.captionGroups
                      : project.transcript && project.transcript.length > 0
                      ? groupTranscriptWords(project.transcript, 4)
                      : []
                  }
                  currentTime={currentTime}
                  onUpdateGroups={handleUpdateGroups}
                  onSeek={sourceTime => {
                    const clip = project.timeline?.enabled ? project.timeline.clips.find(clip => clip.assetId === project.audio?.id && project.timeline!.tracks.find(track => track.id === clip.trackId)?.kind === 'captions' && sourceTime * 1000 >= clip.sourceStartMs && sourceTime * 1000 < clip.sourceStartMs + clip.durationMs) : undefined;
                    handleSeek(clip ? (clip.startMs + sourceTime * 1000 - clip.sourceStartMs) / 1000 : sourceTime);
                  }}
                  onClearAll={handleClearAllTranscript}
                  onAutoDetectTranscript={handleTranscribe}
                  isTranscribing={isTranscribing}
                />
              </div>
          </div>
            </>
          )}
        </section>

        {/* CENTER COLUMN: Real-Time Canvas Video Preview OR Live Thumbnail Cover Output */}
        <main className={`${compactPanel === 'preview' ? 'flex' : 'hidden'} xl:flex flex-1 min-w-0 min-h-0 flex-col bg-zinc-950 items-center justify-start p-2 sm:p-3 overflow-hidden relative`}>
          <div className="flex flex-col items-center w-full h-full min-h-0 relative">
            {/* Center Mode Switcher Tabs */}
            <div className="shrink-0 flex items-center justify-between w-full max-w-sm sm:max-w-md mb-2 px-1 text-xs z-20">
              <div className="flex items-center gap-1.5 bg-zinc-900/90 p-1 rounded-xl border border-zinc-800 shadow-sm">
                <Button
                  type="button"
                  onClick={() => {
                    setCenterViewMode('thumbnail');
                    setRightTab('thumbnail');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    centerViewMode === 'thumbnail'
                      ? 'bg-amber-400 text-black font-bold shadow-sm'
                      : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                  }`}
                  title="Switch to Live Thumbnail Cover Output"
                >
                  <ImageIcon className={`w-3.5 h-3.5 ${centerViewMode === 'thumbnail' ? 'fill-black' : 'text-amber-400'}`} />
                  <span>Thumbnail Cover</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setCenterViewMode('video');
                    setRightTab('style');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    centerViewMode === 'video'
                      ? 'bg-amber-400 text-black font-bold shadow-sm'
                      : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                  }`}
                  title="Switch to Video Reel Playback Preview"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Video Reel</span>
                </Button>
              </div>

              <span className="text-[11px] font-mono text-zinc-400 px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                {centerViewMode === 'thumbnail'
                  ? `${currentThumbSettings.aspectRatio === '16:9' ? '1920 × 1080' : currentThumbSettings.aspectRatio === '1:1' ? '1080 × 1080' : currentThumbSettings.aspectRatio === '4:5' ? '1080 × 1350' : '1080 × 1920'}`
                  : `${project.outputSettings.width} × ${project.outputSettings.height}`}
              </span>
            </div>

            {centerViewMode === 'thumbnail' ? (
              <ThumbnailPreview
                settings={currentThumbSettings}
                image={project.image}
                mediaAssets={allImageAssets}
                outputSettings={project.outputSettings}
                onUploadMedia={handleUploadThumbnailMedia}
                onSelectMediaAsset={handleImageUploaded}
                onOpenMediaPicker={() => setIsThumbnailMediaPickerOpen(true)}
                onSwitchToVideo={() => {
                  setCenterViewMode('video');
                  setRightTab('style');
                }}
                onDownload={handleDownloadThumbnail}
                onApplyAsReelImage={handleApplyThumbnailAsReelImage}
                onToggleSafeArea={() => {
                  handleChangeThumbnailSettings({
                    ...currentThumbSettings,
                    showSafeArea: currentThumbSettings.showSafeArea === false ? true : false,
                  });
                }}
                onUpdateSettings={(updates) => {
                  handleChangeThumbnailSettings({
                    ...currentThumbSettings,
                    ...updates,
                  });
                }}
                onEditBadge={() => {
                  setRightTab('thumbnail');
                  setThumbnailSubTab('badge');
                }}
                onEditTitle={() => {
                  setRightTab('thumbnail');
                  setThumbnailSubTab('content');
                }}
              />
            ) : project.timeline?.enabled ? (
              <TimelinePreview thumbnailCoverUrl={thumbnailCover.url} seekVersion={timelineSeekVersion} project={project} currentTime={currentTime} playing={isPlaying} onTime={setCurrentTime} onPlaying={setIsPlaying} />
            ) : (
              <div className="relative flex min-h-0 w-full flex-1 items-center justify-center">
              <CaptionPreview
                image={project.image}
                audioUrl={project.audio?.fileUrl}
                transcript={project.transcript}
                captionGroups={project.captionGroups}
                captionStyle={project.captionStyle}
                outputSettings={project.outputSettings}
                currentTime={currentTime}
                isPlaying={isPlaying}
                onTogglePlay={togglePlay}
                onSeek={handleSeek}
                totalDuration={audioDuration}
                speaker1Color={project.speaker1Color || '#FFFFFF'}
                speaker2Color={project.speaker2Color || '#06B6D4'}
                sfxCues={project.sfxCues}
                autoSfxEnabled={project.autoSfxEnabled !== false}
                onUpdateStyle={(updates) =>
                  handleChangeStyle({ ...project.captionStyle, ...updates })
                }
              />
              {!isPlaying && currentTime <= 0 && <ThumbnailPoster url={thumbnailCover.url} onPlay={togglePlay} />}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT COLUMN: Caption Style & Thumbnail Style Tabs */}
        <section className={`${compactPanel === 'style' ? 'flex' : 'hidden'} xl:flex w-full xl:w-72 2xl:w-96 flex-1 xl:flex-none flex-col border-l border-zinc-800 bg-zinc-950 shrink-0 min-h-0`}>
          {/* Tab Headers: Clean 2 tabs only */}
          <div className="flex border-b border-zinc-800 bg-zinc-900/60 p-1.5 gap-1 shrink-0">
            <Button
              onClick={() => {
                setRightTab('thumbnail');
                setCenterViewMode('thumbnail');
              }}
              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                rightTab === 'thumbnail'
                  ? 'bg-amber-400 text-black shadow-sm font-bold'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
              }`}
            >
              <Palette className={`w-3.5 h-3.5 ${rightTab === 'thumbnail' ? 'text-black' : 'text-amber-400'}`} />
              <span>Thumbnail Style</span>
            </Button>

            <Button
              onClick={() => {
                setRightTab('style');
                setCenterViewMode('video');
              }}
              className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                rightTab === 'style'
                  ? 'bg-amber-400 text-black shadow-sm font-bold'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
              }`}
            >
              <SlidersHorizontal className={`w-3.5 h-3.5 ${rightTab === 'style' ? 'text-black' : 'text-amber-400'}`} />
              <span>Caption Styles</span>
            </Button>
          </div>

          {/* Right Tab Body (Scrollable Box) */}
          <div className={`flex-1 min-h-0 p-3 ${rightTab === 'canvas' ? 'overflow-y-auto' : 'overflow-hidden'}`}>
            {rightTab === 'canvas' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                    <Tv className="w-4 h-4 text-amber-400" />
                    <span>Platform & Canvas Settings</span>
                  </div>
                  <Button
                    type="button"
                    onClick={() => setRightTab('style')}
                    className="text-[11px] text-zinc-400 hover:text-white px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 cursor-pointer transition-colors"
                  >
                    Back to Styles
                  </Button>
                </div>
                <OutputSettingsPanel
                  settings={project.outputSettings}
                  onChangeSettings={handleChangeOutput}
                  audioDuration={audioDuration}
                />
              </div>
            ) : rightTab === 'thumbnail' ? (
              <ThumbnailStylePanel
                settings={currentThumbSettings}
                onChangeSettings={handleChangeThumbnailSettings}
                titleAction={
                  <TitleSuggestionsButton
                    sourceKey={titleSourceKey}
                    source={getTitleSource}
                    platform="instagram"
                    applyLabel="Apply to Thumbnail"
                    onApply={title => updateProjectWithHistory(previous => {
                      if (previous.id !== project.id) throw new Error('The reel changed. Reopen AI Titles and try again.');
                      const settings = previous.thumbnailSettings ?? currentThumbSettings;
                      return settings.title === title ? previous : {
                        ...previous,
                        thumbnailSettings: { ...settings, title },
                        updatedAt: new Date().toISOString(),
                      };
                    })}
                  />
                }
                projectTitle={project.title}
                captionGroups={project.captionGroups}
                image={project.image}
                onDownload={handleDownloadThumbnail}
                onApplyAsReelImage={handleApplyThumbnailAsReelImage}
                activeSubTab={thumbnailSubTab}
                onSelectSubTab={setThumbnailSubTab}
              />
            ) : (
              <CaptionStylePanel
                style={project.captionStyle}
                onChangeStyle={handleChangeStyle}
              />
            )}
          </div>
        </section>
      </div>

      {/* BOTTOM SECTION: Full Interactive Scrubber & Audio Waveform Timeline */}
      {savedReelLoadError ? <div role="alert" className="bg-red-950 px-4 py-3 text-sm text-red-200">{savedReelLoadError} · <a href="/saved-reels">Return to Saved Reels</a></div> : (!savedReelId || savedReelSession) && <SavedReelActions project={project} session={savedReelSession} onUpdateProject={updates => updateProjectWithHistory(previous => ({ ...previous, ...updates, updatedAt: new Date().toISOString() }))} onSaved={(reel) => { setSavedReelSession(reel); setProject(previous => previous === project ? reel.project : previous); if (!savedReelId) router.push(`/reel-maker?savedReel=${encodeURIComponent(reel.id)}`); }} />}
      <footer className="shrink-0">
        <ProfessionalTimeline project={project} userMediaLibrary={userMediaLibrary} onLibraryMutated={fetchUserMediaLibrary} currentTime={currentTime} isPlaying={isPlaying} onSeek={handleSeek} onTogglePlay={togglePlay} onUndo={undo} onRedo={redo} canUndo={historyIndex > 0} canRedo={historyIndex < history.length - 1} onTrimChange={handleTrimChange} onOpenSmartEditor={() => setIsSmartEditorOpen(true)}
          trackSettingsTarget={trackSettingsTarget}
          onOpenTrackPanel={kind => { setTrackPanel(kind); setCompactPanel('media'); }}
          thumbnailCoverUrl={thumbnailCover.url} thumbnailCoverError={thumbnailCover.error} onEditThumbnail={handleEditThumbnailCover}
          onThumbnailCoverChange={cover => updateProjectWithHistory(previous => ({ ...previous, thumbnailCover: cover, updatedAt: new Date().toISOString() }))}
          onAutoSyncCaptions={handleTranscribe} isSyncingCaptions={isTranscribing}
          onCaptionEffects={() => { setCompactPanel('style'); setRightTab('style'); setCenterViewMode('video'); }}
          onCaptionSourceChange={(assetId, groups) => updateProjectWithHistory(previous => updateCaptionSource(previous, assetId, groups))}
          onEditCaptions={() => { setTrackPanel(null); setCompactPanel('media'); setCenterViewMode('video'); setRightTab('style'); }} onRemoveMedia={async assetId => {
          const previous = editingSnapshot.current.project;
          const asset = projectTimelineAssets(previous).find(asset => asset.id === assetId) || userMediaLibrary.find(asset => asset.id === assetId);
          if (!asset) throw new Error('Media is no longer available.');
          // Validate linked-track locks for every reference matching this media before deleting bytes.
          let simulated = removeReelMedia(previous, assetId);
          for (const item of projectTimelineAssets(previous)) {
            if (item.fileUrl === asset.fileUrl) simulated = removeReelMedia(simulated, item.id);
          }
          const response = await fetch('/api/caption-maker/media', {
            method: 'DELETE', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileUrl: asset.fileUrl }),
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.error || 'Media deletion failed.');
          const current = editingSnapshot.current.project;
          const deleted = new Set<string>(result.deletedUrls);
          let next = current;
          for (const item of projectTimelineAssets(current)) {
            if (deleted.has(item.fileUrl)) next = removeReelMedia(next, item.id);
          }
          // Permanent deletion must not leave Undo snapshots pointing at removed files.
          editingSnapshot.current = { project: next, index: 0 };
          setProject(next); setHistory([next]); setHistoryIndex(0); setRenderResult(null);
          audioRef.current?.pause(); bgMusicRef.current?.pause(); setIsPlaying(false); setCurrentTime(0);
          setTimelineSeekVersion(value => value + 1);
          fetchUserMediaLibrary();
        }} onChange={timeline => {
          audioRef.current?.pause(); bgMusicRef.current?.pause(); setIsPlaying(false);
          if (!project.timeline?.enabled) setCurrentTime(0);
          const videoTrack = timeline.tracks.find(t => t.kind === 'video');
          const videoClip = videoTrack ? timeline.clips.find(c => c.trackId === videoTrack.id) : undefined;
          const videoAsset = videoClip ? timeline.assets.find(a => a.id === videoClip.assetId) : undefined;
          const syncImage: ImageAsset | undefined = videoAsset ? {
            id: videoAsset.id,
            fileUrl: videoAsset.fileUrl,
            fileName: videoAsset.fileName,
            fileSize: 0,
            width: videoAsset.width || 1080,
            height: videoAsset.height || 1920,
            format: videoAsset.fileUrl.split('.').pop()?.toUpperCase() || 'MP4',
            fitMode: videoAsset.fitMode || 'cover',
            position: videoAsset.position || 'center',
            scale: videoAsset.scale ?? 100,
            mediaType: videoAsset.mediaType === 'image' ? ('image' as const) : ('video' as const),
            duration: videoAsset.durationMs ? videoAsset.durationMs / 1000 : undefined,
          } : undefined;

          // Resolve primary voice / audio asset from timeline (audio track clip or video clip)
          const audioTrack = timeline.tracks.find(t => t.kind === 'audio');
          const audioClip = audioTrack ? timeline.clips.find(c => c.trackId === audioTrack.id) : undefined;
          const audioAsset = audioClip ? timeline.assets.find(a => a.id === audioClip.assetId) : undefined;
          const voiceAsset = audioAsset || (videoAsset?.mediaType === 'video' && videoAsset.hasAudio !== false ? videoAsset : undefined);

          updateProjectWithHistory(previous => {
            let nextAudio = previous.audio;
            if (
              voiceAsset &&
              (!previous.audio ||
                previous.audio.fileUrl === '/sample-audio.mp3' ||
                (previous.audio.id !== voiceAsset.id && previous.audio.id !== `aud_${voiceAsset.id}`))
            ) {
              const audioId = voiceAsset.mediaType === 'video' && !voiceAsset.id.startsWith('aud_')
                ? `aud_${voiceAsset.id}`
                : voiceAsset.id;
              nextAudio = {
                id: audioId,
                fileUrl: voiceAsset.fileUrl,
                storagePath: voiceAsset.fileUrl,
                fileName: voiceAsset.fileName || 'Voice Audio',
                fileSize: (voiceAsset as any).fileSize || 0,
                duration: voiceAsset.durationMs ? voiceAsset.durationMs / 1000 : (previous.audio?.duration || 30),
                format: voiceAsset.fileUrl.split('.').pop()?.toUpperCase() || 'MP3',
                sourceType: voiceAsset.mediaType === 'video' ? 'video' : 'audio',
                sourceVideo: videoAsset && videoAsset.mediaType === 'video' ? {
                  id: videoAsset.id,
                  fileUrl: videoAsset.fileUrl,
                  fileName: videoAsset.fileName,
                  fileSize: 0,
                  width: videoAsset.width || 1080,
                  height: videoAsset.height || 1920,
                  format: videoAsset.fileUrl.split('.').pop()?.toUpperCase() || 'MP4',
                  fitMode: videoAsset.fitMode || 'cover',
                  position: videoAsset.position || 'center',
                  scale: videoAsset.scale ?? 100,
                  mediaType: 'video',
                  duration: videoAsset.durationMs ? videoAsset.durationMs / 1000 : undefined,
                } : undefined,
              };
            }
            if (nextAudio?.duration && Math.abs((audioDuration || 0) - nextAudio.duration) > 0.05) {
              setAudioDuration(nextAudio.duration);
            }
            return {
              ...previous,
              audio: nextAudio || previous.audio,
              image: syncImage || previous.image,
              mediaAssets: syncImage ? [...new Map([...(previous.mediaAssets || []).map(a => [a.id, a] as const), [syncImage.id, syncImage] as const]).values()] : previous.mediaAssets,
              timeline: commitTimeline({ ...timeline, fps: previous.outputSettings.fps, captionSources: { ...timeline.captionSources, ...(nextAudio ? { [nextAudio.id]: { transcript: previous.transcript, captionGroups: previous.captionGroups, sfxCues: previous.sfxCues } } : {}) } }),
              trimRange: undefined,
              renderedVideoUrl: undefined,
              renderedVideoPath: undefined,
              renderedSrtUrl: undefined,
              renderedSrtPath: undefined,
              updatedAt: new Date().toISOString()
            };
          });
        }} />
      </footer>

      {/* Render / Export Modal */}
      <ExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        project={project}
        onStartRender={handleStartRender}
        onUpdateOutputSettings={handleChangeOutput}
        onDownloadThumbnail={handleDownloadThumbnail}
        isRendering={isRendering}
        renderProgress={renderProgress}
        renderStatusText={renderStatusText}
        renderResult={renderResult}
        onOpenThumbnailCreator={() => {
          setIsExportOpen(false);
          setRightTab('thumbnail');
          setCenterViewMode('thumbnail');
        }}
        onOpenSocialPost={() => {
          setIsExportOpen(false);
          router.push('/social-post');
        }}
      />

      {/* AI Smart Editing & Silence Studio Modal */}
      <SmartEditorModal
        isOpen={isSmartEditorOpen}
        onClose={() => setIsSmartEditorOpen(false)}
        words={project.transcript}
        captionGroups={project.captionGroups}
        totalDuration={audioDuration}
        audio={project.audio}
        fillerSegments={project.fillerSegments}
        onApplyTrimmedAudio={(data) => {
          setAudioDuration(data.duration);
          updateProjectWithHistory((prev) => ({
            ...prev,
            audio: prev.audio
              ? {
                  ...prev.audio,
                  fileUrl: data.audioUrl,
                  storagePath: data.storagePath || prev.audio.storagePath,
                  duration: data.duration,
                }
              : undefined,
            transcript: data.transcript,
            captionGroups: data.captionGroups,
            fillerSegments: [],
            isAudioSynced: true,
            syncVersion: 4,
            updatedAt: new Date().toISOString(),
          }));
        }}
        onUpdateWords={(updatedWords) => {
          const newGroups = groupTranscriptWords(updatedWords, 4);
          updateProjectWithHistory((prev) => ({
            ...prev,
            transcript: updatedWords,
            captionGroups: newGroups,
            updatedAt: new Date().toISOString(),
          }));
        }}
        onSetTrimRange={(range) => {
          handleTrimChange(range.start, range.end);
        }}
      />

      {/* Keyboard Shortcuts Dialog */}
      <KeyboardShortcutsDialog
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      {/* Project Version History, Snapshots & Crash Recovery Modal */}
      <ProjectHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        currentProject={project}
        onRestoreProject={handleRestoreProject}
        onDuplicateProject={handleDuplicateProject}
      />

      {/* Thumbnail Media Picker Popup */}
      {isThumbnailMediaPickerOpen && (
        <TimelineMediaPicker
          title="Thumbnail Image"
          subtitle="Choose an image for your thumbnail cover or upload a new one"
          imageOnly
          assets={allImageAssets.map((img) => ({
            id: img.id,
            fileName: img.fileName,
            fileUrl: img.fileUrl,
            mediaType: 'image',
            durationMs: 0,
            hasAudio: false,
            fitMode: img.fitMode,
            position: img.position,
            scale: img.scale,
          }))}
          onAdd={(assetId) => {
            const selected = allImageAssets.find((a) => a.id === assetId);
            if (selected) {
              handleImageUploaded(selected);
            }
            setIsThumbnailMediaPickerOpen(false);
          }}
          onUpload={(newAsset) => {
            const imgAsset: ImageAsset = {
              id: newAsset.id,
              fileName: newAsset.fileName,
              fileUrl: newAsset.fileUrl,
              fileSize: 0,
              width: newAsset.width || 1080,
              height: newAsset.height || 1920,
              format: 'png',
              fitMode: 'cover',
              position: 'center',
              scale: 100,
              mediaType: 'image',
            };
            handleImageUploaded(imgAsset);
            setIsThumbnailMediaPickerOpen(false);
            fetchUserMediaLibrary();
          }}
          onDelete={async (assetId) => {
            const asset = allImageAssets.find((a) => a.id === assetId);
            if (!asset) return;
            const previous = editingSnapshot.current.project;
            let simulated = removeReelMedia(previous, assetId);
            for (const item of projectTimelineAssets(previous)) {
              if (item.fileUrl === asset.fileUrl) simulated = removeReelMedia(simulated, item.id);
            }
            const response = await fetch('/api/caption-maker/media', {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fileUrl: asset.fileUrl }),
            });
            const result = await response.json().catch(() => null);
            if (!response.ok || !result?.success) {
              throw new Error(result?.error || 'Failed to delete image from library.');
            }
            const deleted = new Set<string>(result.deletedUrls || [asset.fileUrl]);
            let next = editingSnapshot.current.project;
            for (const item of projectTimelineAssets(next)) {
              if (deleted.has(item.fileUrl)) next = removeReelMedia(next, item.id);
            }
            if (next.image?.id === assetId || deleted.has(next.image?.fileUrl || '')) {
              next = {
                ...next,
                image: undefined,
                thumbnailSettings: next.thumbnailSettings
                  ? { ...next.thumbnailSettings, customBgUrl: undefined }
                  : undefined,
                updatedAt: new Date().toISOString(),
              };
            }
            editingSnapshot.current = { project: next, index: 0 };
            setProject(next);
            setHistory([next]);
            setHistoryIndex(0);
            fetchUserMediaLibrary();
          }}
          onToggleFavorite={fetchUserMediaLibrary}
          onClose={() => setIsThumbnailMediaPickerOpen(false)}
        />
      )}
    </div>
  </DashboardLayout>
);
}

export default function CaptionMakerPage() {
  return (
    <Suspense
      fallback={<SiteLoader label="Loading Reel Maker…" />}
    >
      <CaptionMakerPageContent />
    </Suspense>
  );
}
