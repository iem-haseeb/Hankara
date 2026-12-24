import { TOTP, Secret } from 'otpauth';
import { DEMO_MFA_SECRET } from './demo.js';

const left = 30 - (Math.floor(Date.now() / 1000) % 30);
console.log(`${new TOTP({ secret: Secret.fromBase32(DEMO_MFA_SECRET) }).generate()}  (changes in ${left}s; each account accepts a code once)`);
