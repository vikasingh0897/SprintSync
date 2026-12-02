const mongoose = require('mongoose');
const User = require('../models/User');
const Sprint = require('../models/Sprint');
const Employee = require('../models/Employee');
const Task = require('../models/Task');
const BoardColumn = require('../models/Column');
const Notification = require('../models/Notification');
const { INITIAL_COLUMNS } = require('../seedData');
const bcrypt = require('bcryptjs');

let memSeq = 0;
function nextMemId(prefix) {
  memSeq += 1;
  return `${prefix}-${Date.now()}-${memSeq}`;
}

function isValidObjectId(id) {
  return typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id);
}

// In-memory fallback stores (zero dummy data)
let memUsers = [
  {
    _id: 'user-admin-001',
    name: 'Admin User',
    email: 'admin@admin.com',
    passwordHash: bcrypt.hashSync('admin@1234', 10),
    role: 'admin',
    department: 'Management',
    isVerified: true,
  },
];

let memSprints = [];

let memColumns = INITIAL_COLUMNS.map((c, i) => ({
  _id: `col-${i + 1}`,
  ...c,
}));

let memEmployees = [];

let memTasks = [];

let memNotifications = [];

function isDbActive() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

// ── Sprints ────────────────────────────────────────────────
const sprintService = {
  async getAll() {
    if (isDbActive()) return await Sprint.find().sort({ createdAt: -1 });
    return [...memSprints].reverse();
  },
  async getActive() {
    if (isDbActive()) return await Sprint.findOne({ status: 'active' });
    return memSprints.find((s) => s.status === 'active') || null;
  },
  async findById(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Sprint.findById(id);
    }
    return memSprints.find((s) => s._id.toString() === id.toString()) || null;
  },
  async create(data) {
    if (isDbActive()) {
      if (data.status === 'active') {
        await Sprint.updateMany({ status: 'active' }, { status: 'planning' });
      }
      return await Sprint.create(data);
    }
    const newSprint = {
      _id: nextMemId('sprint'),
      ...data,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    if (newSprint.status === 'active') {
      memSprints.forEach((s) => {
        if (s.status === 'active') s.status = 'planning';
      });
    }
    memSprints.push(newSprint);
    return newSprint;
  },
  async update(id, data) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      if (data.status === 'active') {
        await Sprint.updateMany({ _id: { $ne: id }, status: 'active' }, { status: 'planning' });
      }
      return await Sprint.findByIdAndUpdate(id, data, { new: true });
    }
    const idx = memSprints.findIndex((s) => s._id.toString() === id.toString());
    if (idx === -1) return null;
    if (data.status === 'active') {
      memSprints.forEach((s) => {
        if (s.status === 'active') s.status = 'planning';
      });
    }
    memSprints[idx] = { ...memSprints[idx], ...data, updatedAt: new Date() };
    return memSprints[idx];
  },
  async delete(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      await Task.deleteMany({ sprintId: id });
      return await Sprint.findByIdAndDelete(id);
    }
    const idx = memSprints.findIndex((s) => s._id.toString() === id.toString());
    if (idx === -1) return null;
    memTasks = memTasks.filter((t) => String(t.sprintId) !== String(id));
    const removed = memSprints.splice(idx, 1)[0];
    return removed;
  },
};

// ── Employees ──────────────────────────────────────────────
const employeeService = {
  async getAll() {
    if (isDbActive()) return await Employee.find().sort({ createdAt: -1 });
    return [...memEmployees];
  },
  async findByEmail(email) {
    if (isDbActive()) return await Employee.findOne({ email: email.toLowerCase() });
    return memEmployees.find((e) => e.email.toLowerCase() === email.toLowerCase());
  },
  async findByToken(token) {
    if (isDbActive()) return await Employee.findOne({ confirmationToken: token });
    return memEmployees.find((e) => e.confirmationToken === token);
  },
  async findById(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Employee.findById(id);
    }
    return memEmployees.find((e) => e._id.toString() === id.toString());
  },
  async create(data) {
    if (isDbActive()) return await Employee.create(data);
    const newEmp = {
      _id: nextMemId('emp'),
      tasksCompleted: 0,
      tasksInProgress: 0,
      tasksPending: 0,
      completionRate: 0,
      avgScore: 85,
      joinedDate: new Date().toISOString().split('T')[0],
      ...data,
      createdAt: new Date(),
    };
    memEmployees.unshift(newEmp);
    return newEmp;
  },
  async update(id, data) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Employee.findByIdAndUpdate(id, data, { new: true });
    }
    const idx = memEmployees.findIndex((e) => e._id.toString() === id.toString());
    if (idx === -1) return null;
    memEmployees[idx] = { ...memEmployees[idx], ...data, updatedAt: new Date() };
    return memEmployees[idx];
  },
  async delete(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Employee.findByIdAndDelete(id);
    }
    const idx = memEmployees.findIndex((e) => e._id.toString() === id.toString());
    if (idx === -1) return null;
    return memEmployees.splice(idx, 1)[0];
  },
  async syncTaskStats() {
    const [employees, tasks, columns] = await Promise.all([
      this.getAll(),
      taskService.getAll(),
      columnService.getAll(),
    ]);

    const doneColIds = new Set(
      columns
        .filter((c) => {
          const cid = (c.columnId || c.id || '').toLowerCase();
          const title = (c.title || '').toLowerCase();
          return cid === 'col-done' || title === 'done' || title.includes('complete');
        })
        .map((c) => c.columnId || c.id)
    );
    doneColIds.add('col-done');

    const activeColIds = new Set(
      columns
        .filter((c) => {
          const cid = (c.columnId || c.id || '').toLowerCase();
          const title = (c.title || '').toLowerCase();
          return cid === 'col-inprogress' || cid === 'col-review' || title.includes('progress') || title.includes('review');
        })
        .map((c) => c.columnId || c.id)
    );
    activeColIds.add('col-inprogress');
    activeColIds.add('col-review');

    const updatedEmployees = [];

    for (const emp of employees) {
      const empId = String(emp._id || emp.id);
      const empName = (emp.name || '').trim().toLowerCase();

      const empTasks = tasks.filter((t) => {
        if (t.assigneeId && String(t.assigneeId) === empId) return true;
        if (!t.assigneeId && t.assignee && empName && t.assignee.trim().toLowerCase() === empName) return true;
        return false;
      });

      const tasksCompleted = empTasks.filter((t) => doneColIds.has(t.columnId)).length;
      const tasksInProgress = empTasks.filter((t) => !doneColIds.has(t.columnId) && activeColIds.has(t.columnId)).length;
      const tasksPending = empTasks.length - tasksCompleted - tasksInProgress;
      const completionRate = empTasks.length > 0 ? Math.round((tasksCompleted / empTasks.length) * 100) : 0;
      const avgScore = empTasks.length > 0 ? Math.min(100, Math.round(70 + (tasksCompleted / empTasks.length) * 30)) : 85;

      if (
        emp.tasksCompleted !== tasksCompleted ||
        emp.tasksInProgress !== tasksInProgress ||
        emp.tasksPending !== tasksPending ||
        emp.completionRate !== completionRate ||
        emp.avgScore !== avgScore
      ) {
        const updated = await this.update(empId, {
          tasksCompleted,
          tasksInProgress,
          tasksPending,
          completionRate,
          avgScore,
        });
        if (updated) updatedEmployees.push(updated);
      }
    }

    return updatedEmployees;
  },
};

// ── Tasks ──────────────────────────────────────────────────
const taskService = {
  async getAll(filter = {}) {
    if (isDbActive()) {
      const query = {};
      if (filter.sprintId) {
        if (!isValidObjectId(String(filter.sprintId))) return [];
        query.sprintId = filter.sprintId;
      }
      if (filter.columnId) query.columnId = filter.columnId;
      return await Task.find(query).sort({ order: 1, createdAt: 1 });
    }
    let tasks = [...memTasks];
    if (filter.sprintId) tasks = tasks.filter((t) => String(t.sprintId) === String(filter.sprintId));
    if (filter.columnId) tasks = tasks.filter((t) => t.columnId === filter.columnId);
    return tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  },
  async findById(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Task.findById(id);
    }
    return memTasks.find((t) => t._id.toString() === id.toString()) || null;
  },
  async getNextOrder(columnId, sprintId) {
    const filter = { columnId };
    if (sprintId) filter.sprintId = sprintId;
    const colTasks = await this.getAll(filter);
    if (colTasks.length === 0) return 0;
    const maxOrder = colTasks.reduce((max, t) => Math.max(max, Number(t.order ?? 0)), -1);
    return Math.max(colTasks.length, maxOrder + 1);
  },
  async create(data) {
    const order =
      data.order !== undefined
        ? Number(data.order)
        : await this.getNextOrder(data.columnId || 'col-backlog', data.sprintId);

    if (isDbActive()) {
      return await Task.create({ ...data, order });
    }
    const newTask = {
      _id: nextMemId('task'),
      storyPoints: 3,
      category: 'Feature',
      ...data,
      order,
      createdAt: new Date(),
    };
    memTasks.push(newTask);
    return newTask;
  },
  async update(id, data) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Task.findByIdAndUpdate(id, data, { new: true });
    }
    const idx = memTasks.findIndex((t) => t._id.toString() === id.toString());
    if (idx === -1) return null;
    memTasks[idx] = { ...memTasks[idx], ...data, updatedAt: new Date() };
    return memTasks[idx];
  },
  async moveAndReorder(id, targetColumnId, targetOrder = 0, orderedTaskIds = null) {
    const existing = await this.findById(id);
    if (!existing) return null;

    const sourceColumnId = existing.columnId;
    const sprintId = existing.sprintId ? String(existing.sprintId) : null;

    // Gather all tasks in the target column (same sprint if applicable)
    const targetFilter = { columnId: targetColumnId };
    if (sprintId) targetFilter.sprintId = sprintId;
    const rawTargetTasks = await this.getAll(targetFilter);
    const otherTargetTasks = rawTargetTasks.filter((t) => String(t._id || t.id) !== String(id));

    let orderedIds = [];
    if (Array.isArray(orderedTaskIds) && orderedTaskIds.length > 0) {
      const targetIdSet = new Set(otherTargetTasks.map((t) => String(t._id || t.id)));
      targetIdSet.add(String(id));

      for (const candidateId of orderedTaskIds) {
        const strId = String(candidateId);
        if (targetIdSet.has(strId) && !orderedIds.includes(strId)) {
          orderedIds.push(strId);
        }
      }
      // Ensure moved task is included even if caller omitted it
      if (!orderedIds.includes(String(id))) {
        const insertAt = Math.max(0, Math.min(Number(targetOrder) || 0, orderedIds.length));
        orderedIds.splice(insertAt, 0, String(id));
      }
      // Append any remaining tasks in target column not in orderedTaskIds (e.g. filtered view)
      for (const t of otherTargetTasks) {
        const tid = String(t._id || t.id);
        if (!orderedIds.includes(tid)) orderedIds.push(tid);
      }
    } else {
      orderedIds = otherTargetTasks.map((t) => String(t._id || t.id));
      const insertAt = Math.max(0, Math.min(Number(targetOrder) || 0, orderedIds.length));
      orderedIds.splice(insertAt, 0, String(id));
    }

    const finalOrder = orderedIds.indexOf(String(id));

    // Persist target column order & moved task columnId
    await Promise.all(
      orderedIds.map((taskId, idx) =>
        this.update(taskId, taskId === String(id) ? { columnId: targetColumnId, order: idx } : { order: idx })
      )
    );

    // Re-index source column sequentially if cross-column move
    if (sourceColumnId && sourceColumnId !== targetColumnId) {
      const sourceFilter = { columnId: sourceColumnId };
      if (sprintId) sourceFilter.sprintId = sprintId;
      const sourceTasks = (await this.getAll(sourceFilter)).filter(
        (t) => String(t._id || t.id) !== String(id)
      );
      await Promise.all(
        sourceTasks.map((t, idx) => this.update(t._id || t.id, { order: idx }))
      );
    }

    const updatedTask = await this.findById(id);
    return {
      task: updatedTask,
      sourceColumnId,
      targetColumnId,
      order: finalOrder >= 0 ? finalOrder : 0,
      orderedTaskIds: orderedIds,
    };
  },
  async delete(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Task.findByIdAndDelete(id);
    }
    const idx = memTasks.findIndex((t) => t._id.toString() === id.toString());
    if (idx === -1) return null;
    return memTasks.splice(idx, 1)[0];
  },
  async deleteByColumn(columnId) {
    if (isDbActive()) {
      return await Task.deleteMany({ columnId });
    }
    memTasks = memTasks.filter((t) => t.columnId !== columnId);
    return { deleted: true };
  },
};

// ── Columns ────────────────────────────────────────────────
const columnService = {
  async getAll() {
    if (isDbActive()) return await BoardColumn.find().sort({ order: 1, createdAt: 1 });
    return [...memColumns].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  },
  async create(data) {
    if (isDbActive()) return await BoardColumn.create(data);
    const newCol = {
      _id: nextMemId('col'),
      ...data,
    };
    memColumns.push(newCol);
    return newCol;
  },
  async update(id, data) {
    if (isDbActive()) return await BoardColumn.findOneAndUpdate({ columnId: id }, data, { new: true });
    const idx = memColumns.findIndex((c) => c.columnId === id || c._id === id);
    if (idx === -1) return null;
    memColumns[idx] = { ...memColumns[idx], ...data };
    return memColumns[idx];
  },
  async delete(id) {
    if (isDbActive()) return await BoardColumn.findOneAndDelete({ columnId: id });
    const idx = memColumns.findIndex((c) => c.columnId === id || c._id === id);
    if (idx === -1) return null;
    return memColumns.splice(idx, 1)[0];
  },
};

// ── Users ──────────────────────────────────────────────────
const userService = {
  async findByEmail(email) {
    if (isDbActive()) return await User.findOne({ email: email.toLowerCase() }).select('+password');
    return memUsers.find((u) => u.email.toLowerCase() === email.toLowerCase());
  },
  async findById(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await User.findById(id).select('-password');
    }
    const u = memUsers.find((u) => u._id.toString() === id.toString());
    if (!u) return null;
    const { passwordHash, ...safeUser } = u;
    return safeUser;
  },
  async create(data) {
    if (isDbActive()) return await User.create(data);
    const salt = bcrypt.genSaltSync(10);
    const hash = bcrypt.hashSync(data.password, salt);
    const newUser = {
      _id: nextMemId('user'),
      name: data.name,
      email: data.email.toLowerCase(),
      passwordHash: hash,
      role: data.role || 'employee',
      department: data.department || 'General',
      isVerified: true,
      createdAt: new Date(),
    };
    memUsers.push(newUser);
    const { passwordHash, ...safeUser } = newUser;
    return safeUser;
  },
  async verifyPassword(user, password) {
    if (isDbActive() && user.matchPassword) {
      return await user.matchPassword(password);
    }
    return bcrypt.compareSync(password, user.passwordHash || user.password);
  },
};

// ── Notifications ──────────────────────────────────────────
const notificationService = {
  async getAll(recipientId) {
    if (isDbActive()) {
      return await Notification.find({
        $or: [{ recipientId }, { recipientId: null }],
      }).sort({ createdAt: -1 }).limit(30);
    }
    return memNotifications.filter((n) => !n.recipientId || n.recipientId === recipientId);
  },
  async create(data) {
    if (isDbActive()) return await Notification.create(data);
    const newNotif = {
      _id: nextMemId('notif'),
      isRead: false,
      ...data,
      createdAt: new Date(),
    };
    memNotifications.unshift(newNotif);
    if (memNotifications.length > 50) memNotifications.pop();
    return newNotif;
  },
  async markRead(id) {
    if (isDbActive()) {
      if (!isValidObjectId(String(id))) return null;
      return await Notification.findByIdAndUpdate(id, { isRead: true }, { new: true });
    }
    const notif = memNotifications.find((n) => n._id.toString() === id.toString());
    if (notif) notif.isRead = true;
    return notif;
  },
  async markAllRead(recipientId) {
    if (isDbActive()) {
      return await Notification.updateMany(
        { $or: [{ recipientId }, { recipientId: null }] },
        { isRead: true }
      );
    }
    memNotifications.forEach((n) => {
      if (!n.recipientId || n.recipientId === recipientId) n.isRead = true;
    });
    return { success: true };
  },
};

module.exports = {
  sprintService,
  employeeService,
  taskService,
  columnService,
  userService,
  notificationService,
  isDbActive,
};
