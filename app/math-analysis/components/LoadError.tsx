import React from 'react';

interface LoadErrorProps {
  title: string;
  message: string;
  onRetry: () => void;
  /** Inside an existing card: drop the card background and margin. */
  inline?: boolean;
}

export default function LoadError({ title, message, onRetry, inline = false }: LoadErrorProps) {
  return (
    <div
      role="alert"
      className={inline ? undefined : 'ma-card'}
      style={inline ? undefined : { backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}
    >
      <div style={{ color: '#ef4444', fontSize: '16px', fontWeight: 'bold' }}>{title}</div>
      <div style={{ color: '#9ca3af', fontSize: '14px', margin: '4px 0 12px', overflowWrap: 'anywhere' }}>{message}</div>
      <button
        type="button"
        onClick={onRetry}
        style={{
          padding: '8px 16px',
          backgroundColor: '#3b82f6',
          color: '#fff',
          border: 'none',
          borderRadius: '6px',
          cursor: 'pointer',
          fontSize: '14px',
        }}
      >
        Retry
      </button>
    </div>
  );
}
