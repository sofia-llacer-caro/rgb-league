import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const socket = io('http://localhost:3001', { autoConnect: false });

function App() {
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const [playerName, setPlayerName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [joinedRoom, setJoinedRoom] = useState(null);
  const [role, setRole] = useState('guest');
  const [playerId, setPlayerId] = useState('');
  const [selectedImage, setSelectedImage] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [point, setPoint] = useState(null);
  const [answerRgb, setAnswerRgb] = useState({ r: 0, g: 0, b: 0 });
  const [guessRgb, setGuessRgb] = useState({ r: 128, g: 128, b: 128 });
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

  const handleCreateRoom = () => {
    socket.emit('create-room', { hostName: playerName || 'Host' });
  };

  const handleJoinRoom = () => {
    socket.emit('join-room', { roomCode: roomCode.toUpperCase(), playerName: playerName || 'Player' });
  };

  const readImageFile = (file) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      setImageDataUrl(dataUrl);
      setSelectedImage(dataUrl);
      setPoint(null);
      setAnswerRgb({ r: 0, g: 0, b: 0 });
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    if (file) readImageFile(file);
  };

  const handleImageClick = (event) => {
    if (!imageDataUrl || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const pixelX = Math.floor(x * scaleX);
    const pixelY = Math.floor(y * scaleY);
    const imageData = ctx.getImageData(pixelX, pixelY, 1, 1).data;
    const nextPoint = { x: pixelX, y: pixelY };
    setPoint(nextPoint);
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

  const previewStyle = {
    background: `rgb(${guessRgb.r}, ${guessRgb.g}, ${guessRgb.b})`
  };

  return (
    <div className="app-shell">
      <header className="hero-card">
        <div>
          <p className="eyebrow">Mobile-first multiplayer game</p>
          <h1>RGBLeague</h1>
          <p>Host captures a wall or building color and let players guess the RGB value.</p>
        </div>
        <div className="status-pill">{isConnected ? 'Live' : 'Offline'}</div>
      </header>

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

      {joinedRoom ? (
        <section className="panel">
          <h2>Room {joinedRoom}</h2>
          <p>Players connected: {roomState?.players?.length || 0}</p>
          <ul className="player-list">
            {(roomState?.players || []).map((player) => (
              <li key={player.id}>
                <span>{player.name}</span>
                <strong>{player.totalScore}</strong>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {isHost && joinedRoom ? (
        <section className="panel">
          <h2>Host setup</h2>
          <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={handleFileChange} />
          <p className="hint">Take a photo or upload one, then tap the target point.</p>
          {selectedImage ? (
            <div className="image-wrapper">
              <canvas
                ref={canvasRef}
                width={360}
                height={480}
                onClick={handleImageClick}
              />
            </div>
          ) : null}

          {selectedImage ? (
            <div className="preview-box">
              <img src={selectedImage} alt="Selected preview" onLoad={() => {
                const canvas = canvasRef.current;
                const ctx = canvas.getContext('2d');
                const img = new Image();
                img.src = selectedImage;
                img.onload = () => {
                  const width = 360;
                  const height = Math.round((img.height / img.width) * width);
                  canvas.width = width;
                  canvas.height = height;
                  ctx.drawImage(img, 0, 0, width, height);
                };
              }} />
            </div>
          ) : null}

          {point ? (
            <div className="answer-box">
              <p>Selected point: {point.x}, {point.y}</p>
              <p>Answer RGB: {answerRgb.r}, {answerRgb.g}, {answerRgb.b}</p>
              <div className="swatch" style={{ background: `rgb(${answerRgb.r}, ${answerRgb.g}, ${answerRgb.b})` }} />
            </div>
          ) : null}

          <button onClick={handleHostSubmitRound}>Publish round</button>
          {currentRound?.revealed ? <button onClick={handleNextRound}>Next round</button> : null}
        </section>
      ) : null}

      {!isHost && joinedRoom ? (
        <section className="panel">
          <h2>Guess the color</h2>
          {currentRound && currentRound.photo ? (
            <div className="image-wrapper">
              <img src={currentRound.photo} alt="Guess target" />
            </div>
          ) : (
            <p>Waiting for host to create a round…</p>
          )}

          {currentRound && currentRound.photo ? (
            <div className="picker">
              <label>R <input type="range" min="0" max="255" value={guessRgb.r} onChange={(e) => setGuessRgb({ ...guessRgb, r: Number(e.target.value) })} /></label>
              <label>G <input type="range" min="0" max="255" value={guessRgb.g} onChange={(e) => setGuessRgb({ ...guessRgb, g: Number(e.target.value) })} /></label>
              <label>B <input type="range" min="0" max="255" value={guessRgb.b} onChange={(e) => setGuessRgb({ ...guessRgb, b: Number(e.target.value) })} /></label>
              <div className="swatch" style={previewStyle} />
              <p>Current guess: {guessRgb.r}, {guessRgb.g}, {guessRgb.b}</p>
              <button onClick={handleGuessSubmit}>{hasGuessed ? 'Update guess' : 'Submit guess'}</button>
            </div>
          ) : null}

          {currentRound && currentRound.revealed ? (
            <div className="answer-box">
              <p>Actual RGB: {currentRound.answerRgb.r}, {currentRound.answerRgb.g}, {currentRound.answerRgb.b}</p>
              <div className="swatch" style={{ background: `rgb(${currentRound.answerRgb.r}, ${currentRound.answerRgb.g}, ${currentRound.answerRgb.b})` }} />
            </div>
          ) : null}
        </section>
      ) : null}

      {roomState && roomState.currentRound?.revealed ? (
        <section className="panel">
          <h2>Round results</h2>
          <ol>
            {(roomState.currentRound.guesses || []).sort((a, b) => (b.score || 0) - (a.score || 0)).map((guess) => (
              <li key={guess.playerId}>
                {guess.playerName}: {guess.score ?? 0} pts (distance {guess.distance?.toFixed(1) || 'n/a'})
              </li>
            ))}
          </ol>
          {isHost ? <button onClick={handleReveal}>Reveal round</button> : null}
        </section>
      ) : null}

      {isHost && currentRound && !currentRound.revealed ? (
        <section className="panel">
          <button onClick={handleReveal}>Reveal round</button>
        </section>
      ) : null}
    </div>
  );
}

export default App;
