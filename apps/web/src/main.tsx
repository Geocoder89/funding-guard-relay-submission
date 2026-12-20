import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkspaceGate } from './WorkspaceGate';
import './funding-guard.css';
const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(
  <StrictMode>
    <WorkspaceGate />
  </StrictMode>,
);
