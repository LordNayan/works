'use client';

import React from 'react';
import { DotLottieReact, setWasmUrl } from '@lottiefiles/dotlottie-react';
import { isEverHostedDeployment } from '@/lib/about-info';

// The player fetches its engine from a public CDN unless told otherwise. A self-hosted
// installation serves the copy `scripts/copy-dotlottie-player.mjs` puts in `public/` instead.
const OWN_PLAYER_URL = '/dotlottie-player.wasm';

if (typeof window !== 'undefined' && !isEverHostedDeployment(window.location.origin)) {
    setWasmUrl(OWN_PLAYER_URL);
}

interface DotLottiePlayerProps {
    src?: string;
    loop?: boolean;
    autoplay?: boolean;
    className?: string;
    style?: React.CSSProperties;
}

const DotLottiePlayer: React.FC<DotLottiePlayerProps> = ({
    src = '/auth-default.lottie',
    loop = true,
    autoplay = true,
    className,
    style,
}) => {
    return (
        <div className={className} style={style}>
            <DotLottieReact src={src} loop={loop} autoplay={autoplay} />
        </div>
    );
};

export default DotLottiePlayer;
