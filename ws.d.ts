import 'ws';
import type { Role } from './types';

declare module 'ws' {
  interface WebSocket {
    user?: {
      userId: string;
      role: Role;
    };
    rooms?: Set<string>;
  }
}