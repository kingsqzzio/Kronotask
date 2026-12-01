import { Capacitor } from '@capacitor/core';
import { UserProfile } from '../types';
import { getStoredUserProfile, saveStoredUserProfile } from './firebase';

export interface KingsVerifyResult {
  authenticated: boolean;
  kingsDelegated: boolean;
  standalone?: boolean;
  user: UserProfile | null;
}

function isKingsHubOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'kings.qzz.io' || host.endsWith('.kings.qzz.io');
}

function parseUserFromPayload(payload: any): UserProfile | null {
  if (!payload || typeof payload !== 'object') return null;

  const candidate =
    (payload.user && typeof payload.user === 'object' ? payload.user : null) ||
    (payload.data?.user && typeof payload.data.user === 'object' ? payload.data.user : null) ||
    payload;

  const id = String(
    candidate.id || candidate.userId || candidate.uid || payload.userId || payload.id || ''
  ).trim();
  const email = String(candidate.email || payload.email || '').trim();
  const role = String(candidate.role || payload.role || 'user').trim();
  const rawName = String(
    candidate.displayName || candidate.name || candidate.username || payload.name || ''
  ).trim();
  const photoURL = candidate.photoURL || candidate.avatar || candidate.picture || undefined;

  const isExplicitlyUnauth = payload.authenticated === false || payload.ok === false;
  if (isExplicitlyUnauth || (!id && !email)) {
    return null;
  }

  return {
    uid: id || email,
    email,
    displayName: rawName || (email ? email.split('@')[0] : 'Usuario Kings'),
    photoURL,
    role,
    authProvider: 'kings',
  };
}

function buildPrefixedVerifyUrl(): string {
  const base = (import.meta as any).env?.BASE_URL || '/chronotask/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}api/auth/verify`;
}

export async function verifyKingsHubSession(): Promise<KingsVerifyResult> {
  if (Capacitor.isNativePlatform()) {
    return {
      authenticated: false,
      kingsDelegated: false,
      standalone: true,
      user: getStoredUserProfile(),
    };
  }

  const fromKingsDomain = isKingsHubOrigin();
  const endpoints = ['/api/auth/verify'];
  const prefixedUrl = buildPrefixedVerifyUrl();
  if (prefixedUrl !== '/api/auth/verify') {
    endpoints.push(prefixedUrl);
  }

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
        },
        cache: 'no-store',
      });

      if (response.status === 401 || response.status === 403) {
        saveStoredUserProfile(null);
        return {
          authenticated: false,
          kingsDelegated: true,
          standalone: false,
          user: null,
        };
      }

      if (!response.ok) {
        continue;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        continue;
      }

      const data = await response.json();
      const parsedUser = parseUserFromPayload(data);

      if (parsedUser) {
        saveStoredUserProfile(parsedUser);
        return {
          authenticated: true,
          kingsDelegated: true,
          standalone: false,
          user: parsedUser,
        };
      }

      if (data?.standalone) {
        return {
          authenticated: false,
          kingsDelegated: fromKingsDomain,
          standalone: !fromKingsDomain,
          user: null,
        };
      }
    } catch {
      // Try next endpoint or fall back cleanly if offline
    }
  }

  return {
    authenticated: false,
    kingsDelegated: fromKingsDomain,
    standalone: !fromKingsDomain,
    user: null,
  };
}
