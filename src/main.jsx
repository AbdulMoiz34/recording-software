import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import App from './App.jsx';
import { clog, installGlobalErrorLog } from './clientlog.js';
import './styles.css';
import './product.css';

installGlobalErrorLog();

// Shows the error instead of a blank page, and reports it to the server
class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { clog('error', `React crash: ${error?.stack || error} | ${info?.componentStack?.slice(0, 800)}`); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h1>Something went wrong</h1>
        <p>The error was saved on the server (system_logs/client.log).</p>
        <pre>{String(this.state.error?.message || this.state.error)}</pre>
        <button className="btn primary" onClick={() => location.reload()}>Reload the page</button>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(<ErrorBoundary><App /></ErrorBoundary>);
