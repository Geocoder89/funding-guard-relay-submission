// Import-safe workspace boundary. Browser startup belongs only to main.tsx.
export { ApiError, fetchPortfolio } from './api/client';
export { createPortfolioStore } from './portfolio/store';
