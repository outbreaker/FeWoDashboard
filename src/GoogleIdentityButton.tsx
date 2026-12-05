import { useEffect, useRef } from 'react';

export interface GoogleIdentityConfig {
  client_id: string;
  login_uri: string;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: Record<string, unknown>) => void;
          renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
          prompt: () => void;
        };
      };
    };
  }
}

const gisScript = 'https://accounts.google.com/gsi/client';

// Google Identity Services im Redirect-Modus: kein Popup (wird von mobilen Browsern und PWAs blockiert).
// Google sendet das ID-Token per POST an login_uri (api/login_callback.php), One Tap startet automatisch.
export default function GoogleIdentityButton({ config }: { config: GoogleIdentityConfig }) {
  const button = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.google?.accounts?.id && button.current) {
      // Skript wurde bereits zuvor geladen und wertet die data-Attribute nicht erneut aus.
      window.google.accounts.id.initialize({ client_id: config.client_id, login_uri: config.login_uri, ux_mode: 'redirect', itp_support: true });
      window.google.accounts.id.renderButton(button.current, { type: 'standard', theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill' });
      window.google.accounts.id.prompt();
      return;
    }
    if (document.querySelector(`script[src="${gisScript}"]`)) return;
    const script = document.createElement('script');
    script.src = gisScript;
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  }, [config.client_id, config.login_uri]);
  return <div className="google-identity">
    <div id="g_id_onload" data-client_id={config.client_id} data-login_uri={config.login_uri} data-ux_mode="redirect" data-auto_prompt="true" data-itp_support="true" data-context="signin" />
    <div ref={button} className="g_id_signin" data-type="standard" data-theme="outline" data-size="large" data-text="signin_with" data-shape="pill" />
  </div>;
}
