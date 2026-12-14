import mba from './fetch/mba.txt?raw';
import debian from './fetch/debian.txt?raw';
import pve from './fetch/pve.txt?raw';
import android from './fetch/android.txt?raw';

export const devices = [
	{ id: 'mba', title: '主力机', note: 'MacBook Air M4', ansi: mba },
	{ id: 'debian', title: '备用机', note: 'Debian-13', ansi: debian },
	{ id: 'android', title: '手机', note: '小米 14', ansi: android },
	{ id: 'pve', title: 'PVE 服务器', note: '家里云', ansi: pve },
] as const;
