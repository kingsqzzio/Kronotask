import { BiometricRecord } from '../types';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import { Capacitor } from '@capacitor/core';

const STORAGE_KEY = 'chronotask_biometrics_record';
const VAULT_LOCKED_KEY = 'chronotask_vault_locked';

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function isBiometricsAvailable(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await NativeBiometric.isAvailable();
      return Boolean(res.isAvailable);
    } catch (e) {
      console.warn('Native biometric availability check error:', e);
      return false;
    }
  }
  const isIframe = typeof window !== 'undefined' && window.self !== window.top;
  return Boolean(!isIframe && typeof window !== 'undefined' && window.PublicKeyCredential);
}

export function getBiometricRecord(): BiometricRecord {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error(e);
  }
  return { registered: false };
}

export function saveBiometricRecord(record: BiometricRecord) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
}

export function isVaultLocked(): boolean {
  return localStorage.getItem(VAULT_LOCKED_KEY) === 'true';
}

export function setVaultLocked(locked: boolean) {
  localStorage.setItem(VAULT_LOCKED_KEY, locked ? 'true' : 'false');
}

export async function registerBiometricCredential(userName: string): Promise<boolean> {
  const isNative = Capacitor.isNativePlatform();

  if (isNative) {
    try {
      await NativeBiometric.verifyIdentity({
        reason: 'Registrar la huella dactilar o PIN del dispositivo para Taskings',
        title: 'Bóveda Biométrica Taskings',
        subtitle: 'Lector de Huella y PIN del Sistema',
        description: 'Escanear huella dactilar o ingresar PIN configurado en tu Android',
      });

      const record: BiometricRecord = {
        registered: true,
        credentialId: `native-biometric-${Date.now()}`,
        userName,
        registeredAt: new Date().toISOString(),
        lastAuthenticated: new Date().toISOString(),
      };
      saveBiometricRecord(record);
      setVaultLocked(false);
      return true;
    } catch (err: any) {
      console.warn('Native biometric registration failed or cancelled:', err);
      throw new Error(`Huella o PIN no reconocido: ${err.message || 'Operación cancelada por el usuario'}`);
    }
  }

  const isIframe = typeof window !== 'undefined' && window.self !== window.top;
  if (!isIframe && typeof window !== 'undefined' && window.PublicKeyCredential) {
    const challenge = new Uint8Array(32);
    window.crypto.getRandomValues(challenge);
    const userId = new Uint8Array(16);
    window.crypto.getRandomValues(userId);

    const publicKeyCredentialCreationOptions: PublicKeyCredentialCreationOptions = {
      challenge,
      rp: {
        name: 'Taskings Kanban',
        id: window.location.hostname,
      },
      user: {
        id: userId,
        name: userName || 'usuario@taskings',
        displayName: userName || 'Usuario Taskings',
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        requireResidentKey: false,
      },
      timeout: 60000,
      attestation: 'none',
    };

    const credential = (await navigator.credentials.create({
      publicKey: publicKeyCredentialCreationOptions,
    })) as PublicKeyCredential | null;

    if (credential && credential.id) {
      const record: BiometricRecord = {
        registered: true,
        credentialId: credential.id,
        userName,
        registeredAt: new Date().toISOString(),
        lastAuthenticated: new Date().toISOString(),
      };
      saveBiometricRecord(record);
      setVaultLocked(false);
      return true;
    }
  }

  throw new Error('La autenticación biométrica WebAuthn no está disponible en este entorno.');
}

export async function verifyBiometricCredential(): Promise<boolean> {
  const record = getBiometricRecord();
  if (!record.registered) {
    throw new Error('No hay biometría registrada aún.');
  }

  const isNative = Capacitor.isNativePlatform();

  if (isNative) {
    try {
      await NativeBiometric.verifyIdentity({
        reason: 'Desbloquear acceso a tus tableros y tareas',
        title: 'Bóveda Biométrica Taskings',
        subtitle: 'Autenticación del Sistema',
        description: 'Usa tu huella dactilar o el PIN configurado en tu Android',
      });

      record.lastAuthenticated = new Date().toISOString();
      saveBiometricRecord(record);
      setVaultLocked(false);
      return true;
    } catch (err: any) {
      console.warn('Native biometric verification failed:', err);
      throw new Error(`Verificación fallida: ${err.message || 'Huella dactilar o PIN no coinciden'}`);
    }
  }

  const isIframe = typeof window !== 'undefined' && window.self !== window.top;
  if (
    !isIframe &&
    typeof window !== 'undefined' &&
    window.PublicKeyCredential &&
    record.credentialId &&
    !record.credentialId.startsWith('passkey-app-') &&
    !record.credentialId.startsWith('native-biometric-')
  ) {
    const challenge = new Uint8Array(32);
    window.crypto.getRandomValues(challenge);
    const credentialIdBytes = base64UrlToUint8Array(record.credentialId);

    const publicKeyCredentialRequestOptions: PublicKeyCredentialRequestOptions = {
      challenge,
      timeout: 60000,
      rpId: window.location.hostname,
      allowCredentials: [{ id: credentialIdBytes.buffer as ArrayBuffer, type: 'public-key' }],
      userVerification: 'required',
    };

    const assertion = await navigator.credentials.get({
      publicKey: publicKeyCredentialRequestOptions,
    });

    if (assertion) {
      record.lastAuthenticated = new Date().toISOString();
      saveBiometricRecord(record);
      setVaultLocked(false);
      return true;
    }
  }

  throw new Error('No se pudo verificar la credencial biométrica en este navegador.');
}

export function clearBiometrics() {
  localStorage.removeItem(STORAGE_KEY);
  setVaultLocked(false);
}
