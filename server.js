const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const mongoose = require('mongoose');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json());

// ===== لینک دیتابیس (این رو با لینک خودت عوض کن) =====
const MONGO_URI = 'mongodb+srv://amiralisharafi666666_db_user:WJcKA5fKdsRShqj0@cluster0.2vmkw.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0';

mongoose.connect(MONGO_URI)
  .then(() => console.log('✅ متصل به دیتابیس MongoDB'))
  .catch(err => console.log('❌ خطا در اتصال به دیتابیس:', err));

// ===== مدل‌های دیتابیس =====
const userSchema = new mongoose.Schema({
  id: { type: String, unique: true },
  name: String,
  phone: String,
  coins: { type: Number, default: 100 },
  level: { type: Number, default: 1 },
  xp: { type: Number, default: 0 },
  wins: { type: Number, default: 0 },
  likes: { type: Number, default: 0 },
  referralCode: String,
  referrals: [String],
  gameStats: {
    dinko: { type: Number, default: 0 },
    quiz: { type: Number, default: 0 },
    crossword: { type: Number, default: 0 },
    backgammon: { type: Number, default: 0 }
  },
  frames: [String],
  avatar: String
});
const User = mongoose.model('User', userSchema);

const roomSchema = new mongoose.Schema({
  id: String,
  code: Number,
  name: String,
  admin: String,
  adminId: String,
  players: [String],
  playersId: [String],
  readyPlayers: [String],
  status: { type: String, default: 'waiting' },
  game: { type: String, default: 'dinko' },
  createdAt: { type: Date, default: Date.now }
});
const Room = mongoose.model('Room', roomSchema);

const messageSchema = new mongoose.Schema({
  roomId: String,
  senderId: String,
  senderName: String,
  text: String,
  time: String,
  timestamp: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);

// ===== توابع کمکی با دیتابیس =====
async function findUser(userId) {
  return await User.findOne({ id: userId });
}

async function findRoom(roomId) {
  return await Room.findOne({ id: roomId });
}

async function broadcastRooms() {
  const rooms = await Room.find({ status: 'waiting' });
  io.emit('room_list', rooms);
}

// ===== رویدادهای Socket =====
io.on('connection', (socket) => {
  console.log('🟢 کاربر متصل:', socket.id);

  socket.on('auth', async (data) => {
    const user = await findUser(data.userId);
    if (!user) {
      socket.emit('auth_failed', { message: 'کاربر پیدا نشد' });
      return;
    }
    socket.userId = user.id;
    socket.emit('auth_success', { user });
    broadcastRooms();
  });

  socket.on('create_room', async (data) => {
    const admin = await findUser(data.adminId);
    if (!admin) return;

    const room = new Room({
      id: Date.now().toString(),
      code: Math.floor(10000 + Math.random() * 90000),
      name: data.name || 'روم بدون نام',
      admin: admin.name,
      adminId: admin.id,
      players: [admin.name],
      playersId: [admin.id],
      readyPlayers: [admin.id],
      game: data.game || 'dinko'
    });

    await room.save();
    socket.join(room.id);
    socket.emit('room_created', room);
    broadcastRooms();
  });

  socket.on('join_room', async (data) => {
    const room = await findRoom(data.roomId);
    const user = await findUser(data.userId);
    if (!room || !user) return;

    if (!room.playersId.includes(user.id)) {
      room.players.push(user.name);
      room.playersId.push(user.id);
      await room.save();
    }

    socket.join(room.id);
    io.to(room.id).emit('player_joined', {
      userId: user.id,
      name: user.name,
      players: room.players
    });
    socket.emit('room_joined', room);
    broadcastRooms();
  });

  socket.on('start_game', async (data) => {
    const room = await findRoom(data.roomId);
    if (!room || room.adminId !== socket.userId) return;
    room.status = 'playing';
    await room.save();
    io.to(room.id).emit('game_started', { game: room.game });
    broadcastRooms();
  });

  socket.on('send_chat', async (data) => {
    const room = await findRoom(data.roomId);
    if (!room) return;

    const message = new Message({
      roomId: data.roomId,
      senderId: data.senderId,
      senderName: data.senderName,
      text: data.text,
      time: new Date().toLocaleTimeString('fa-IR')
    });
    await message.save();

    io.to(data.roomId).emit('chat_message', {
      sender: data.senderName,
      text: data.text,
      time: message.time
    });
  });

  socket.on('get_chat_history', async (data) => {
    const messages = await Message.find({ roomId: data.roomId })
      .sort({ timestamp: -1 })
      .limit(50);
    socket.emit('chat_history', {
      roomId: data.roomId,
      messages: messages.reverse().map(m => ({
        sender: m.senderName,
        text: m.text,
        time: m.time
      }))
    });
  });

  socket.on('disconnect', async () => {
    if (socket.userId) {
      const rooms = await Room.find({ playersId: socket.userId });
      for (const room of rooms) {
        const idx = room.playersId.indexOf(socket.userId);
        if (idx > -1) {
          room.players.splice(idx, 1);
          room.playersId.splice(idx, 1);
          if (room.players.length === 0) {
            await Room.deleteOne({ id: room.id });
          } else {
            await room.save();
          }
        }
      }
      broadcastRooms();
    }
  });
});

// ===== API =====
app.get('/api/users', async (req, res) => {
  const users = await User.find();
  res.json(users);
});

app.get('/api/user/:id', async (req, res) => {
  const user = await findUser(req.params.id);
  res.json(user || { error: 'کاربر پیدا نشد' });
});

// ===== راه‌اندازی سرور =====
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('🚀 سرور روی پورت', PORT, 'اجرا شد');
  console.log('🗄️ دیتابیس: MongoDB');
});

// ===== کاربر تست =====
async function addTestUser() {
  const exists = await User.findOne({ id: '123456789' });
  if (!exists) {
    const testUser = new User({
      id: '123456789',
      name: 'ادمین تست',
      phone: '09938573869',
      coins: 10000000,
      level: 10,
      xp: 500,
      wins: 100,
      likes: 50,
      referralCode: 'TEST123',
      gameStats: { dinko: 10, quiz: 5, crossword: 3, backgammon: 7 }
    });
    await testUser.save();
    console.log('🧪 کاربر تست اضافه شد');
  }
}
addTestUser();