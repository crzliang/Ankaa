import { api } from './api';

function b64urlToBuf(b64url: string): ArrayBuffer {
	const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
	const base64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(base64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return bytes.buffer;
}

function bufToB64url(buf: ArrayBuffer): string {
	const bytes = new Uint8Array(buf);
	let bin = '';
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function isWebAuthnSupported(): boolean {
	return typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined' && Boolean(navigator.credentials);
}

export async function registerPasskey(name: string) {
	if (!isWebAuthnSupported()) {
		throw new Error('当前浏览器不支持 WebAuthn 通行密钥');
	}
	const opts = await api.adminPasskeyRegisterOptions();
	const pk = opts.publicKey;
	const creationOptions: PublicKeyCredentialCreationOptions = {
		challenge: b64urlToBuf(pk.challenge),
		rp: pk.rp,
		user: {
			id: b64urlToBuf(pk.user.id),
			name: pk.user.name,
			displayName: pk.user.displayName,
		},
		pubKeyCredParams: pk.pubKeyCredParams,
		excludeCredentials: (pk.excludeCredentials || []).map((c: any) => ({
			type: c.type,
			id: b64urlToBuf(c.id),
		})),
		authenticatorSelection: pk.authenticatorSelection,
		timeout: pk.timeout || 60000,
	};

	const cred = (await navigator.credentials.create({
		publicKey: creationOptions,
	})) as PublicKeyCredential | null;

	if (!cred) throw new Error('已取消通行密钥创建');
	const resp = cred.response as AuthenticatorAttestationResponse;
	if (typeof resp.getPublicKey !== 'function') {
		throw new Error('当前浏览器不支持导出 SPKI 公钥，请升级到新版 Chrome / Safari / Firefox');
	}
	const spki = resp.getPublicKey();
	if (!spki) throw new Error('未能从验证器获取公钥');

	return api.adminPasskeyRegisterVerify({
		challenge_token: opts.challenge_token,
		name: name.trim() || '通行密钥',
		id: cred.id,
		clientDataJSON: bufToB64url(resp.clientDataJSON),
		publicKey: bufToB64url(spki),
		alg: typeof resp.getPublicKeyAlgorithm === 'function' ? resp.getPublicKeyAlgorithm() : -7,
	});
}

export async function loginWithPasskey() {
	if (!isWebAuthnSupported()) {
		throw new Error('当前浏览器不支持 WebAuthn 通行密钥');
	}
	const opts = await api.passkeyLoginOptions();
	if (!opts.enabled || !opts.publicKey) {
		throw new Error('尚未注册任何通行密钥');
	}
	const pk = opts.publicKey;
	const requestOptions: PublicKeyCredentialRequestOptions = {
		challenge: b64urlToBuf(pk.challenge),
		rpId: pk.rpId,
		allowCredentials: (pk.allowCredentials || []).map((c: any) => ({
			type: c.type,
			id: b64urlToBuf(c.id),
		})),
		userVerification: pk.userVerification || 'preferred',
		timeout: pk.timeout || 60000,
	};

	const cred = (await navigator.credentials.get({
		publicKey: requestOptions,
	})) as PublicKeyCredential | null;

	if (!cred) throw new Error('已取消通行密钥验证');
	const resp = cred.response as AuthenticatorAssertionResponse;

	return api.passkeyLoginVerify({
		challenge_token: opts.challenge_token,
		id: cred.id,
		clientDataJSON: bufToB64url(resp.clientDataJSON),
		authenticatorData: bufToB64url(resp.authenticatorData),
		signature: bufToB64url(resp.signature),
	});
}
