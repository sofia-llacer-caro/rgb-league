import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';

// Dev: talk to the standalone server via whatever host loaded this page (so LAN devices work, not just localhost).
// Prod: frontend (GitHub Pages) and backend (Render) are different origins, so the backend URL must be
// baked in at build time via VITE_SERVER_URL. Falls back to same-origin for single-service deployments.
const socketUrl = import.meta.env.DEV
  ? `http://${window.location.hostname}:3001`
  : import.meta.env.VITE_SERVER_URL || window.location.origin;
const socket = io(socketUrl, { autoConnect: false });

const DEFAULT_GUESS = { r: 128, g: 128, b: 128 };
const MAX_PHOTO_DIMENSION = 1000;

// With object-fit: contain, the image is letterboxed (not cropped) inside its box whenever the box's
// aspect ratio doesn't match the photo's. Any click-to-pixel or marker-position math has to account for
// that empty margin, or it silently drifts off the actual photo content whenever the aspect ratios differ.
function getContainRect(box, natural) {
  const boxRatio = box.width / box.height;
  const natRatio = natural.width / natural.height;
  let width, height;
  if (natRatio > boxRatio) {
    width = box.width;
    height = box.width / natRatio;
  } else {
    height = box.height;
    width = box.height * natRatio;
  }
  return { offsetX: (box.width - width) / 2, offsetY: (box.height - height) / 2, width, height };
}

// Keeps a marker's CSS position (as % of the image element's box) in sync with a content-relative
// point (xPct/yPct as fractions of the actual photo), recomputing whenever the image loads or the
// viewport resizes — needed because the letterbox margin changes with container size.
function useMarkerStyle(imgRef, point, loadKey) {
  const [style, setStyle] = useState(null);

  useEffect(() => {
    if (!point) {
      setStyle(null);
      return undefined;
    }

    const img = imgRef.current;
    if (!img) return undefined;

    const compute = () => {
      if (!img.naturalWidth || !img.naturalHeight) return;
      const rect = img.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const content = getContainRect(rect, { width: img.naturalWidth, height: img.naturalHeight });
      const leftPx = content.offsetX + point.xPct * content.width;
      const topPx = content.offsetY + point.yPct * content.height;
      setStyle({ left: `${(leftPx / rect.width) * 100}%`, top: `${(topPx / rect.height) * 100}%` });
    };

    if (img.complete) compute();
    img.addEventListener('load', compute);
    window.addEventListener('resize', compute);
    return () => {
      img.removeEventListener('load', compute);
      window.removeEventListener('resize', compute);
    };
  }, [imgRef, point?.xPct, point?.yPct, loadKey]);

  return style;
}

function App() {
  const hostImageRef = useRef(null);
  const guessImageRef = useRef(null);
  const revealImageRef = useRef(null);
  const fileInputRef = useRef(null);
  const [playerName, setPlayerName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [joinedRoom, setJoinedRoom] = useState(null);
  const [role, setRole] = useState('guest');
  const [playerId, setPlayerId] = useState('');
  const [selectedImage, setSelectedImage] = useState('');
  const [point, setPoint] = useState(null);
  const [answerRgb, setAnswerRgb] = useState({ r: 0, g: 0, b: 0 });
  const [guessRgb, setGuessRgb] = useState(DEFAULT_GUESS);
  const [error, setError] = useState('');
  const [roomState, setRoomState] = useState(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    socket.connect();

    socket.on('connect', () => setIsConnected(true));
    socket.on('disconnect', () => setIsConnected(false));
    socket.on('room-created', ({ code, playerId, role }) => {
      setJoinedRoom(code);
      setRoomCode(code);
      setPlayerId(playerId);
      setRole(role);
      setError('');
    });
    socket.on('joined-room', ({ code, playerId, role }) => {
      setJoinedRoom(code);
      setRoomCode(code);
      setPlayerId(playerId);
      setRole(role);
      setError('');
    });
    socket.on('room-state', (state) => setRoomState(state));
    socket.on('room-error', ({ message }) => setError(message));

    return () => {
      socket.off('connect');
      socket.off('disconnect');
      socket.off('room-created');
      socket.off('joined-room');
      socket.off('room-state');
      socket.off('room-error');
      socket.disconnect();
    };
  }, []);

  const currentRound = roomState?.currentRound;
  const isHost = role === 'host';
  const hasGuessed = useMemo(() => {
    return currentRound?.guesses?.some((guess) => guess.playerId === playerId);
  }, [currentRound, playerId]);

  useEffect(() => {
    setGuessRgb(DEFAULT_GUESS);
  }, [currentRound?.id]);

  const hostMarkerStyle = useMarkerStyle(hostImageRef, point, selectedImage);
  const guessMarkerStyle = useMarkerStyle(guessImageRef, currentRound?.point, currentRound?.photo);
  const revealMarkerStyle = useMarkerStyle(revealImageRef, currentRound?.point, currentRound?.photo);

  const handleCreateRoom = () => {
    socket.emit('create-room', { hostName: playerName || 'Host' });
  };

  const handleJoinRoom = () => {
    socket.emit('join-room', { roomCode: roomCode.toUpperCase(), playerName: playerName || 'Player' });
  };

  const readImageFile = (file) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Phone camera photos can be several MB as base64 — well past Socket.IO's message limits and
        // slow to broadcast to every player. Downscale once here; the host samples color from this
        // same resized image, so what they tap is exactly what guessers see.
        const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(img.width, img.height));
        const width = Math.round(img.width * scale);
        const height = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        setSelectedImage(canvas.toDataURL('image/jpeg', 0.85));
        setPoint(null);
        setAnswerRgb({ r: 0, g: 0, b: 0 });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    if (file) readImageFile(file);
  };

  const handleImageClick = (event) => {
    const img = hostImageRef.current;
    if (!img || !img.naturalWidth) return;

    const rect = img.getBoundingClientRect();
    const content = getContainRect(rect, { width: img.naturalWidth, height: img.naturalHeight });
    const localX = event.clientX - rect.left - content.offsetX;
    const localY = event.clientY - rect.top - content.offsetY;
    if (localX < 0 || localY < 0 || localX > content.width || localY > content.height) {
      return; // tapped the letterbox margin, not the photo itself
    }

    const xPct = localX / content.width;
    const yPct = localY / content.height;

    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = img.naturalWidth;
    sampleCanvas.height = img.naturalHeight;
    const ctx = sampleCanvas.getContext('2d');
    ctx.drawImage(img, 0, 0, sampleCanvas.width, sampleCanvas.height);

    const pixelX = Math.min(sampleCanvas.width - 1, Math.floor(xPct * sampleCanvas.width));
    const pixelY = Math.min(sampleCanvas.height - 1, Math.floor(yPct * sampleCanvas.height));
    const imageData = ctx.getImageData(pixelX, pixelY, 1, 1).data;

    setPoint({ x: pixelX, y: pixelY, xPct, yPct });
    setAnswerRgb({ r: imageData[0], g: imageData[1], b: imageData[2] });
  };

  const handleHostSubmitRound = () => {
    if (!selectedImage || !point) {
      setError('Pick a photo and tap a point first.');
      return;
    }

    socket.emit('host-submit-round', {
      photo: selectedImage,
      point,
      answerRgb
    });
    setError('');
  };

  const handleGuessSubmit = () => {
    if (!currentRound) {
      setError('Wait for the host to set a round.');
      return;
    }

    socket.emit('submit-guess', { rgb: guessRgb });
    setError('');
  };

  const handleReveal = () => {
    socket.emit('reveal-round');
  };

  const handleNextRound = () => {
    socket.emit('start-next-round');
  };

  const guessedCount = currentRound?.guesses?.length || 0;
  const totalPlayers = roomState?.players?.length || 0;

  let screen = 'lobby';
  if (joinedRoom) {
    if (roomState?.status === 'guessing') screen = 'guessing';
    else if (roomState?.status === 'revealed') screen = 'reveal';
    else if (isHost) screen = 'host-setup';
    else screen = 'waiting';
  }

  return (
    <div className="app-shell">
      <header className="hero-card">
        <div>
          <p className="eyebrow">Mobile-first multiplayer game</p>
          <h1>RGBLeague</h1>
        </div>
        <div className="status-pill">{isConnected ? 'Live' : 'Offline'}</div>
      </header>

      {screen === 'lobby' ? (
        <section className="panel">
          <h2>Join or host a room</h2>
          <input value={playerName} onChange={(e) => setPlayerName(e.target.value)} placeholder="Your name" />
          <div className="row">
            <input value={roomCode} onChange={(e) => setRoomCode(e.target.value.toUpperCase())} placeholder="Room code" />
            <button onClick={handleJoinRoom}>Join</button>
          </div>
          <button className="secondary" onClick={handleCreateRoom}>Create room</button>
          {error ? <p className="error">{error}</p> : null}
        </section>
      ) : null}

      {screen === 'waiting' ? (
        <section className="panel">
          <h2>Room {joinedRoom}</h2>
          <p className="hint">Waiting for the host to set up the next round…</p>
          <ul className="player-list">
            {(roomState?.players || []).map((player) => (
              <li key={player.id}>
                <span>{player.name}{player.role === 'host' ? ' (host)' : ''}</span>
                <strong>{player.totalScore}</strong>
              </li>
            ))}
          </ul>
          {error ? <p className="error">{error}</p> : null}
        </section>
      ) : null}

      {screen === 'host-setup' ? (
        <section className="panel">
          <h2>Room {joinedRoom} · Host setup</h2>
          <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={handleFileChange} />
          <p className="hint">Take a photo or upload one, then tap the target point. You'll guess blind too — the color itself stays hidden from you.</p>
          {selectedImage ? (
            <div className="image-wrapper">
              <img
                ref={hostImageRef}
                className="pickable-image"
                src={selectedImage}
                alt="Tap to mark the target point"
                onClick={handleImageClick}
              />
              {hostMarkerStyle ? <div className="target-marker" style={hostMarkerStyle} /> : null}
            </div>
          ) : null}

          {point ? (
            <p className="hint">Target point set — tap elsewhere on the photo to move it.</p>
          ) : null}

          <button onClick={handleHostSubmitRound}>Publish round &amp; start guessing</button>
          {error ? <p className="error">{error}</p> : null}
        </section>
      ) : null}

      {screen === 'guessing' && currentRound ? (
        <section className="panel">
          <h2>Guess the color</h2>
          <div className="image-wrapper">
            <img ref={guessImageRef} src={currentRound.photo} alt="Guess target" />
            {guessMarkerStyle ? <div className="target-marker" style={guessMarkerStyle} /> : null}
          </div>

          <div className="target-swatch-block">
            <p className="hint">Match this color:</p>
            <div
              className="swatch"
              style={{ background: `rgb(${currentRound.answerRgb.r}, ${currentRound.answerRgb.g}, ${currentRound.answerRgb.b})` }}
            />
          </div>

          <div className="picker">
            <label>R <input type="range" min="0" max="255" value={guessRgb.r} onChange={(e) => setGuessRgb({ ...guessRgb, r: Number(e.target.value) })} /></label>
            <label>G <input type="range" min="0" max="255" value={guessRgb.g} onChange={(e) => setGuessRgb({ ...guessRgb, g: Number(e.target.value) })} /></label>
            <label>B <input type="range" min="0" max="255" value={guessRgb.b} onChange={(e) => setGuessRgb({ ...guessRgb, b: Number(e.target.value) })} /></label>
            <button onClick={handleGuessSubmit}>{hasGuessed ? 'Update guess' : 'Submit guess'}</button>
            {hasGuessed ? <p className="hint">Guess locked in — feel free to keep adjusting and resubmit.</p> : null}
          </div>
          {error ? <p className="error">{error}</p> : null}

          {isHost ? (
            <div className="admin-controls">
              <p className="hint">{guessedCount} / {totalPlayers} players have guessed.</p>
              <button className="secondary" onClick={handleReveal}>Reveal round to everyone</button>
            </div>
          ) : null}
        </section>
      ) : null}

      {screen === 'reveal' && currentRound ? (
        <section className="panel">
          <h2>Round results</h2>
          <div className="image-wrapper">
            <img ref={revealImageRef} src={currentRound.photo} alt="Revealed target" />
            {revealMarkerStyle ? <div className="target-marker" style={revealMarkerStyle} /> : null}
          </div>
          <div className="answer-box">
            <p>Actual RGB: {currentRound.answerRgb.r}, {currentRound.answerRgb.g}, {currentRound.answerRgb.b}</p>
            <div className="swatch" style={{ background: `rgb(${currentRound.answerRgb.r}, ${currentRound.answerRgb.g}, ${currentRound.answerRgb.b})` }} />
          </div>
          <ol>
            {(currentRound.guesses || []).slice().sort((a, b) => (b.score || 0) - (a.score || 0)).map((guess) => (
              <li key={guess.playerId}>
                {guess.playerName}: {guess.score ?? 0} pts (distance {guess.distance?.toFixed(1) || 'n/a'})
              </li>
            ))}
          </ol>
          <h3>Leaderboard</h3>
          <ul className="player-list">
            {(roomState?.players || []).map((player) => (
              <li key={player.id}>
                <span>{player.name}{player.role === 'host' ? ' (host)' : ''}</span>
                <strong>{player.totalScore}</strong>
              </li>
            ))}
          </ul>
          {isHost ? (
            <div className="admin-controls">
              <button onClick={handleNextRound}>Next phase → new round</button>
            </div>
          ) : (
            <p className="hint">Waiting for host to start the next round…</p>
          )}
        </section>
      ) : null}
    </div>
  );
}

export default App;
