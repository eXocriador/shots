import { createContext, useContext } from 'react';
import { isAdmin, type Level } from './api';

// The session's level, from /api/account/me. A member only reads: screens draw no control the
// server would refuse.

export const LevelContext = createContext<Level>('member');
/** Owner and admins shoot, pin, delete and edit sets. */
export const useCanEdit = (): boolean => isAdmin(useContext(LevelContext));
