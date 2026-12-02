'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  DndContext,
  DragOverlay,
  closestCorners,
  pointerWithin,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragStartEvent,
  DragOverEvent,
  DragEndEvent,
  CollisionDetection,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { Column as ColumnComponent } from './Column';
import { TaskCard } from './TaskCard';
import { NewTaskModal, NewTaskPayload } from './NewTaskModal';
import { INITIAL_BOARD_DATA } from '../data/boardData';
import type { Board as BoardType, Task, Column as ColumnType } from '../data/boardData';
import type { Employee } from '../data/employees';
import { boardApi, tasksApi, employeesApi } from '../lib/api';
import { getSocket } from '../lib/socket';

export type { Task };

interface BoardProps {
  searchQuery?: string;
  sprintId?: string;
}

const COLUMN_COLORS = ['#6366f1', '#f59e0b', '#a855f7', '#10b981', '#ec4899', '#06b6d4', '#f43f5e'];

function mapApiTask(raw: any): Task {
  return {
    id: String(raw._id || raw.id),
    title: raw.title,
    description: raw.description ?? null,
    priority: raw.priority || 'Medium',
    assignee: raw.assignee ?? null,
    assigneeId: raw.assigneeId ? String(raw.assigneeId) : null,
    order: raw.order ?? 0,
    columnId: raw.columnId,
    category: raw.category || 'Feature',
    dueDate: raw.dueDate || undefined,
    storyPoints: raw.storyPoints ?? 3,
  };
}

function mapApiEmployee(e: any): Employee {
  return {
    id: String(e._id || e.id),
    name: e.name,
    email: e.email,
    role: e.role,
    department: e.department,
    avatarColor: e.avatarColor || '#6366f1',
    initials: e.initials || 'EM',
    tasksCompleted: e.tasksCompleted || 0,
    tasksInProgress: e.tasksInProgress || 0,
    tasksPending: e.tasksPending || 0,
    completionRate: e.completionRate || 0,
    avgScore: e.avgScore || 85,
    joinedDate: e.joinedDate || '',
    status: e.status || 'Active',
  };
}

export function Board({ searchQuery = '', sprintId }: BoardProps) {
  const [boardData, setBoardData] = useState<BoardType>(INITIAL_BOARD_DATA);
  const [loadingBoard, setLoadingBoard] = useState(true);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [isNewTaskModalOpen, setIsNewTaskModalOpen] = useState(false);
  const [initialColumnForNewTask, setInitialColumnForNewTask] = useState('');
  const [boardError, setBoardError] = useState<string | null>(null);

  // Add column modal state
  const [isNewColumnModalOpen, setIsNewColumnModalOpen] = useState(false);
  const [newColumnTitle, setNewColumnTitle] = useState('');
  const [newColumnColor, setNewColumnColor] = useState(COLUMN_COLORS[0]);
  const [creatingColumn, setCreatingColumn] = useState(false);

  // Delete confirmation modal state
  const [confirmAction, setConfirmAction] = useState<{
    type: 'task' | 'column';
    id: string;
    label: string;
  } | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  // Detail modal save status
  const [savingDetail, setSavingDetail] = useState<'idle' | 'saving' | 'saved'>('idle');

  // Refs to avoid stale state / async updater bugs during drag & debounced edits
  const boardDataRef = useRef<BoardType>(boardData);
  const dragOriginRef = useRef<{
    columns: ColumnType[];
    activeId: string;
    sourceColId: string;
    sourceIndex: number;
  } | null>(null);
  const pendingEditTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingUpdatesRef = useRef<Record<string, Record<string, any>>>({});
  const selectedTaskRef = useRef<Task | null>(selectedTask);

  useEffect(() => {
    boardDataRef.current = boardData;
  }, [boardData]);

  useEffect(() => {
    selectedTaskRef.current = selectedTask;
  }, [selectedTask]);

  const showError = useCallback((msg: string) => {
    setBoardError(msg);
    setTimeout(() => {
      setBoardError((curr) => (curr === msg ? null : curr));
    }, 5000);
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Kanban-optimized collision detection: prioritize pointerWithin (tasks first, then columns), fallback to closestCorners
  const collisionDetection: CollisionDetection = useCallback((args) => {
    const pointerCollisions = pointerWithin(args);
    if (pointerCollisions.length > 0) {
      const taskCollision = pointerCollisions.find((c) => {
        const container = args.droppableContainers.find((d) => d.id === c.id);
        return container?.data.current?.type === 'Task';
      });
      if (taskCollision) return [taskCollision];
      return pointerCollisions;
    }
    return closestCorners(args);
  }, []);

  // Load board and employees from backend
  useEffect(() => {
    let active = true;
    setLoadingBoard(true);

    Promise.all([
      boardApi.getBoard(sprintId).catch(() => ({ success: false })),
      employeesApi.getAll().catch(() => ({ success: false })),
    ]).then(([boardRes, empRes]) => {
      if (!active) return;

      if (boardRes.success && boardRes.data?.columns?.length > 0) {
        const normalized: BoardType = {
          ...boardRes.data,
          columns: boardRes.data.columns.map((c: any) => ({
            id: String(c.id || c.columnId),
            title: c.title,
            color: c.color || '#6366f1',
            tasks: Array.isArray(c.tasks) ? c.tasks.map(mapApiTask) : [],
          })),
        };
        boardDataRef.current = normalized;
        setBoardData(normalized);
      } else if (!boardRes.success && boardRes.message) {
        showError(boardRes.message);
      }

      if (empRes.success && Array.isArray(empRes.data)) {
        setEmployees(empRes.data.map(mapApiEmployee));
      }

      setLoadingBoard(false);
    });

    return () => {
      active = false;
    };
  }, [sprintId, showError]);

  // Real-time socket listeners for tasks, columns, and employees
  useEffect(() => {
    const socket = getSocket();

    const handleTaskCreated = (newTask: any) => {
      if (sprintId && newTask.sprintId && String(newTask.sprintId) !== String(sprintId)) {
        return;
      }
      const task = mapApiTask(newTask);

      setBoardData((prev) => {
        const alreadyExists = prev.columns.some((c) => c.tasks.some((t) => t.id === task.id));
        if (alreadyExists) return prev;
        const nextColumns = prev.columns.map((c) =>
          c.id === task.columnId ? { ...c, tasks: [...c.tasks, task] } : c
        );
        const next = { ...prev, columns: nextColumns };
        boardDataRef.current = next;
        return next;
      });
    };

    const handleTaskMoved = (data: { id: string; columnId: string; order?: number; orderedTaskIds?: string[] }) => {
      // Ignore socket overwrite while this client is mid-drag
      if (dragOriginRef.current) return;

      setBoardData((prev) => {
        const newData: BoardType = JSON.parse(JSON.stringify(prev));
        let movedTask: Task | null = null;

        for (const col of newData.columns) {
          const idx = col.tasks.findIndex((t: Task) => t.id === String(data.id));
          if (idx !== -1) {
            movedTask = col.tasks.splice(idx, 1)[0];
            break;
          }
        }

        if (!movedTask) return prev;

        movedTask.columnId = data.columnId;
        const targetCol = newData.columns.find((c: ColumnType) => c.id === data.columnId);
        if (targetCol) {
          if (Array.isArray(data.orderedTaskIds) && data.orderedTaskIds.length > 0) {
            const taskMap = new Map<string, Task>();
            for (const t of targetCol.tasks) taskMap.set(t.id, t);
            taskMap.set(movedTask.id, movedTask);

            const reordered: Task[] = [];
            for (const tid of data.orderedTaskIds) {
              const found = taskMap.get(String(tid));
              if (found) {
                reordered.push({ ...found, order: reordered.length });
                taskMap.delete(String(tid));
              }
            }
            for (const leftover of taskMap.values()) {
              reordered.push({ ...leftover, order: reordered.length });
            }
            targetCol.tasks = reordered;
          } else {
            const rawIdx = data.order !== undefined ? Number(data.order) : targetCol.tasks.length;
            const insertIdx = Math.max(0, Math.min(rawIdx, targetCol.tasks.length));
            targetCol.tasks.splice(insertIdx, 0, movedTask);
            targetCol.tasks = targetCol.tasks.map((t, idx) => ({ ...t, order: idx }));
          }
        }

        boardDataRef.current = newData;
        return newData;
      });

      setSelectedTask((current) =>
        current && current.id === String(data.id)
          ? { ...current, columnId: data.columnId, order: data.order ?? current.order }
          : current
      );
    };

    const handleTaskUpdated = (updatedTask: any) => {
      if (sprintId && updatedTask.sprintId && String(updatedTask.sprintId) !== String(sprintId)) {
        return;
      }
      const task = mapApiTask(updatedTask);

      setBoardData((prev) => {
        const newData: BoardType = JSON.parse(JSON.stringify(prev));
        let found = false;

        for (const col of newData.columns) {
          const idx = col.tasks.findIndex((t: Task) => t.id === task.id);
          if (idx !== -1) {
            found = true;
            if (col.id === task.columnId) {
              col.tasks[idx] = task;
            } else {
              col.tasks.splice(idx, 1);
              const targetCol = newData.columns.find((c: ColumnType) => c.id === task.columnId);
              if (targetCol) {
                targetCol.tasks.push(task);
                targetCol.tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
              }
            }
            break;
          }
        }

        if (!found) return prev;
        boardDataRef.current = newData;
        return newData;
      });

      setSelectedTask((current) => {
        if (!current || current.id !== task.id) return current;
        // Preserve any fields currently awaiting debounced save so user typing isn't overwritten
        const pending = pendingUpdatesRef.current[task.id];
        return pending ? { ...task, ...pending } : task;
      });
    };

    const handleTaskDeleted = ({ id }: { id: string }) => {
      setBoardData((prev) => {
        const newData: BoardType = {
          ...prev,
          columns: prev.columns.map((col) => ({
            ...col,
            tasks: col.tasks.filter((t) => t.id !== String(id)),
          })),
        };
        boardDataRef.current = newData;
        return newData;
      });
      setSelectedTask((current) => (current && current.id === String(id) ? null : current));
    };

    const handleColumnCreated = (newCol: any) => {
      const colId = String(newCol.columnId || newCol.id);
      setBoardData((prev) => {
        if (prev.columns.some((c) => c.id === colId)) return prev;
        const next: BoardType = {
          ...prev,
          columns: [
            ...prev.columns,
            {
              id: colId,
              title: newCol.title,
              color: newCol.color || '#6366f1',
              tasks: [],
            },
          ],
        };
        boardDataRef.current = next;
        return next;
      });
    };

    const handleColumnUpdated = (updatedCol: any) => {
      const colId = String(updatedCol.columnId || updatedCol.id);
      setBoardData((prev) => {
        const next: BoardType = {
          ...prev,
          columns: prev.columns.map((c) =>
            c.id === colId ? { ...c, title: updatedCol.title ?? c.title, color: updatedCol.color ?? c.color } : c
          ),
        };
        boardDataRef.current = next;
        return next;
      });
    };

    const handleColumnDeleted = ({ id }: { id: string }) => {
      setBoardData((prev) => {
        const next: BoardType = {
          ...prev,
          columns: prev.columns.filter((c) => c.id !== String(id)),
        };
        boardDataRef.current = next;
        return next;
      });
    };

    const handleEmployeeChanged = () => {
      employeesApi.getAll().then((res) => {
        if (res.success && Array.isArray(res.data)) {
          setEmployees(res.data.map(mapApiEmployee));
        }
      }).catch(() => {});
    };

    socket.on('task:created', handleTaskCreated);
    socket.on('task:moved', handleTaskMoved);
    socket.on('task:updated', handleTaskUpdated);
    socket.on('task:deleted', handleTaskDeleted);
    socket.on('column:created', handleColumnCreated);
    socket.on('column:updated', handleColumnUpdated);
    socket.on('column:deleted', handleColumnDeleted);
    socket.on('employee:created', handleEmployeeChanged);
    socket.on('employee:confirmed', handleEmployeeChanged);
    socket.on('employee:updated', handleEmployeeChanged);
    socket.on('employee:deleted', handleEmployeeChanged);

    return () => {
      socket.off('task:created', handleTaskCreated);
      socket.off('task:moved', handleTaskMoved);
      socket.off('task:updated', handleTaskUpdated);
      socket.off('task:deleted', handleTaskDeleted);
      socket.off('column:created', handleColumnCreated);
      socket.off('column:updated', handleColumnUpdated);
      socket.off('column:deleted', handleColumnDeleted);
      socket.off('employee:created', handleEmployeeChanged);
      socket.off('employee:confirmed', handleEmployeeChanged);
      socket.off('employee:updated', handleEmployeeChanged);
      socket.off('employee:deleted', handleEmployeeChanged);
    };
  }, [sprintId]);

  // Flush any pending debounced task edits on unmount
  useEffect(() => {
    const timers = pendingEditTimersRef.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const findTask = (taskId: string): Task | null => {
    for (const col of boardDataRef.current.columns) {
      const task = col.tasks.find((t) => t.id === taskId);
      if (task) return task;
    }
    return null;
  };

  const handleDragStart = (event: DragStartEvent) => {
    const activeId = String(event.active.id);
    const snapshotCols: ColumnType[] = JSON.parse(JSON.stringify(boardDataRef.current.columns));
    let sourceColId = '';
    let sourceIndex = -1;

    for (const col of snapshotCols) {
      const idx = col.tasks.findIndex((t) => t.id === activeId);
      if (idx !== -1) {
        sourceColId = col.id;
        sourceIndex = idx;
        break;
      }
    }

    dragOriginRef.current = {
      columns: snapshotCols,
      activeId,
      sourceColId,
      sourceIndex,
    };

    const task = findTask(activeId);
    if (task) setActiveTask(task);
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    if (activeId === overId) return;

    const isActiveTask = active.data.current?.type === 'Task';
    const isOverTask = over.data.current?.type === 'Task';
    const isOverColumn = over.data.current?.type === 'Column';

    if (!isActiveTask || (!isOverColumn && !isOverTask)) return;

    const current = boardDataRef.current;
    const activeColumnIndex = current.columns.findIndex((c) => c.tasks.some((t) => t.id === activeId));
    const overColumnIndex = isOverColumn
      ? current.columns.findIndex((c) => c.id === overId)
      : current.columns.findIndex((c) => c.tasks.some((t) => t.id === overId));

    if (activeColumnIndex === -1 || overColumnIndex === -1) return;
    if (activeColumnIndex === overColumnIndex) return;

    const newColumns: ColumnType[] = JSON.parse(JSON.stringify(current.columns));
    const activeTaskIndex = newColumns[activeColumnIndex].tasks.findIndex((t) => t.id === activeId);
    if (activeTaskIndex === -1) return;

    const taskObj = newColumns[activeColumnIndex].tasks.splice(activeTaskIndex, 1)[0];
    taskObj.columnId = newColumns[overColumnIndex].id;

    if (isOverTask) {
      const overTaskIndex = newColumns[overColumnIndex].tasks.findIndex((t) => t.id === overId);
      newColumns[overColumnIndex].tasks.splice(
        overTaskIndex >= 0 ? overTaskIndex : newColumns[overColumnIndex].tasks.length,
        0,
        taskObj
      );
    } else {
      newColumns[overColumnIndex].tasks.push(taskObj);
    }

    const nextBoard: BoardType = { ...current, columns: newColumns };
    boardDataRef.current = nextBoard;
    setBoardData(nextBoard);
  };

  const handleDragCancel = () => {
    setActiveTask(null);
    if (dragOriginRef.current) {
      const reverted: BoardType = {
        ...boardDataRef.current,
        columns: dragOriginRef.current.columns,
      };
      boardDataRef.current = reverted;
      setBoardData(reverted);
      dragOriginRef.current = null;
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveTask(null);
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;

    const { active, over } = event;
    if (!over) {
      if (origin) {
        const reverted: BoardType = { ...boardDataRef.current, columns: origin.columns };
        boardDataRef.current = reverted;
        setBoardData(reverted);
      }
      return;
    }

    const activeId = String(active.id);
    const overId = String(over.id);
    const isOverTask = over.data.current?.type === 'Task';
    const isOverColumn = over.data.current?.type === 'Column';

    const current = boardDataRef.current;
    const activeColumnIndex = current.columns.findIndex((c) => c.tasks.some((t) => t.id === activeId));
    const overColumnIndex = isOverColumn
      ? current.columns.findIndex((c) => c.id === overId)
      : current.columns.findIndex((c) => c.tasks.some((t) => t.id === overId));

    if (activeColumnIndex === -1 || overColumnIndex === -1) {
      if (origin) {
        const reverted: BoardType = { ...current, columns: origin.columns };
        boardDataRef.current = reverted;
        setBoardData(reverted);
      }
      return;
    }

    const nextColumns: ColumnType[] = JSON.parse(JSON.stringify(current.columns));
    const activeTaskIndex = nextColumns[activeColumnIndex].tasks.findIndex((t) => t.id === activeId);
    if (activeTaskIndex === -1) return;

    const targetColId = nextColumns[overColumnIndex].id;

    if (activeColumnIndex !== overColumnIndex) {
      const moved = nextColumns[activeColumnIndex].tasks.splice(activeTaskIndex, 1)[0];
      moved.columnId = targetColId;
      if (isOverTask) {
        const overTaskIndex = nextColumns[overColumnIndex].tasks.findIndex((t) => t.id === overId);
        const insertAt = overTaskIndex >= 0 ? overTaskIndex : nextColumns[overColumnIndex].tasks.length;
        nextColumns[overColumnIndex].tasks.splice(insertAt, 0, moved);
      } else {
        nextColumns[overColumnIndex].tasks.push(moved);
      }
    } else if (isOverTask && activeId !== overId) {
      const overTaskIndex = nextColumns[overColumnIndex].tasks.findIndex((t) => t.id === overId);
      if (overTaskIndex !== -1 && overTaskIndex !== activeTaskIndex) {
        nextColumns[overColumnIndex].tasks = arrayMove(
          nextColumns[overColumnIndex].tasks,
          activeTaskIndex,
          overTaskIndex
        );
      }
    }

    // Re-index order values sequentially in the target column
    nextColumns[overColumnIndex].tasks = nextColumns[overColumnIndex].tasks.map((t, idx) => ({
      ...t,
      columnId: targetColId,
      order: idx,
    }));

    const targetOrder = nextColumns[overColumnIndex].tasks.findIndex((t) => t.id === activeId);
    const orderedTaskIds = nextColumns[overColumnIndex].tasks.map((t) => t.id);

    // Check if nothing actually moved from drag start
    if (origin && origin.sourceColId === targetColId && origin.sourceIndex === targetOrder) {
      return;
    }

    const nextBoard: BoardType = { ...current, columns: nextColumns };
    boardDataRef.current = nextBoard;
    setBoardData(nextBoard);

    try {
      const res = await tasksApi.move(activeId, targetColId, targetOrder, orderedTaskIds);
      if (!res?.success) {
        throw new Error(res?.message || 'Failed to save task position');
      }
    } catch (err: any) {
      if (origin) {
        const reverted: BoardType = { ...boardDataRef.current, columns: origin.columns };
        boardDataRef.current = reverted;
        setBoardData(reverted);
      }
      showError(err?.message || 'Could not move task. Changes reverted.');
    }
  };

  const handleCreateTask = async (payload: NewTaskPayload): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await tasksApi.create({
        ...payload,
        sprintId,
      });

      if (!res?.success || !res?.data) {
        return { success: false, error: res?.message || 'Failed to create task.' };
      }

      const created = mapApiTask(res.data);
      setBoardData((prev) => {
        const exists = prev.columns.some((c) => c.tasks.some((t) => t.id === created.id));
        if (exists) return prev;
        const next: BoardType = {
          ...prev,
          columns: prev.columns.map((c) =>
            c.id === created.columnId ? { ...c, tasks: [...c.tasks, created] } : c
          ),
        };
        boardDataRef.current = next;
        return next;
      });

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Network error while creating task.' };
    }
  };

  const flushTaskUpdate = useCallback(async (taskId: string) => {
    const timer = pendingEditTimersRef.current[taskId];
    if (timer) {
      clearTimeout(timer);
      delete pendingEditTimersRef.current[taskId];
    }

    const payload = pendingUpdatesRef.current[taskId];
    if (!payload || Object.keys(payload).length === 0) return;
    delete pendingUpdatesRef.current[taskId];

    setSavingDetail('saving');
    try {
      const res = await tasksApi.update(taskId, payload);
      if (!res?.success) {
        showError(res?.message || 'Failed to save task changes.');
        setSavingDetail('idle');
        return;
      }
      setSavingDetail('saved');
      setTimeout(() => {
        setSavingDetail((s) => (s === 'saved' ? 'idle' : s));
      }, 1500);
    } catch (err: any) {
      showError(err?.message || 'Network error while saving task.');
      setSavingDetail('idle');
    }
  }, [showError]);

  const closeSelectedTask = () => {
    if (selectedTaskRef.current) {
      flushTaskUpdate(selectedTaskRef.current.id);
    }
    setSelectedTask(null);
    setSavingDetail('idle');
  };

  const updateSelectedTask = async (
    patch: Partial<Task>,
    options: { debounce?: boolean } = {}
  ) => {
    const currentTask = selectedTaskRef.current;
    if (!currentTask) return;

    const updated: Task = { ...currentTask, ...patch };
    selectedTaskRef.current = updated;
    setSelectedTask(updated);

    const isMovingColumn = patch.columnId !== undefined && patch.columnId !== currentTask.columnId;

    if (isMovingColumn) {
      // Clear any pending debounced update before moving
      await flushTaskUpdate(currentTask.id);

      const snapshotCols: ColumnType[] = JSON.parse(JSON.stringify(boardDataRef.current.columns));
      const nextCols: ColumnType[] = JSON.parse(JSON.stringify(boardDataRef.current.columns));

      for (const col of nextCols) {
        col.tasks = col.tasks.filter((t) => t.id !== currentTask.id);
      }
      const targetCol = nextCols.find((c) => c.id === updated.columnId);
      let targetOrder = 0;
      let orderedTaskIds: string[] = [];

      if (targetCol) {
        targetOrder = targetCol.tasks.length;
        targetCol.tasks.push({ ...updated, order: targetOrder });
        targetCol.tasks = targetCol.tasks.map((t, idx) => ({ ...t, order: idx }));
        orderedTaskIds = targetCol.tasks.map((t) => t.id);
      }

      const nextBoard: BoardType = { ...boardDataRef.current, columns: nextCols };
      boardDataRef.current = nextBoard;
      setBoardData(nextBoard);

      setSavingDetail('saving');
      try {
        const res = await tasksApi.move(currentTask.id, updated.columnId, targetOrder, orderedTaskIds);
        if (!res?.success) {
          throw new Error(res?.message || 'Failed to move task.');
        }
        setSavingDetail('saved');
        setTimeout(() => setSavingDetail((s) => (s === 'saved' ? 'idle' : s)), 1500);
      } catch (err: any) {
        const reverted: BoardType = { ...boardDataRef.current, columns: snapshotCols };
        boardDataRef.current = reverted;
        setBoardData(reverted);
        setSelectedTask(currentTask);
        selectedTaskRef.current = currentTask;
        setSavingDetail('idle');
        showError(err?.message || 'Failed to move task status.');
      }
      return;
    }

    // In-place update inside existing column (does NOT jump task to bottom!)
    setBoardData((prev) => {
      const next: BoardType = {
        ...prev,
        columns: prev.columns.map((col) => ({
          ...col,
          tasks: col.tasks.map((t) => (t.id === currentTask.id ? updated : t)),
        })),
      };
      boardDataRef.current = next;
      return next;
    });

    const taskId = currentTask.id;
    pendingUpdatesRef.current[taskId] = {
      ...(pendingUpdatesRef.current[taskId] || {}),
      ...patch,
    };

    if (options.debounce) {
      if (pendingEditTimersRef.current[taskId]) {
        clearTimeout(pendingEditTimersRef.current[taskId]);
      }
      pendingEditTimersRef.current[taskId] = setTimeout(() => {
        flushTaskUpdate(taskId);
      }, 400);
    } else {
      await flushTaskUpdate(taskId);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmAction) return;
    setDeletingItem(true);

    if (confirmAction.type === 'task') {
      const taskId = confirmAction.id;
      const snapshot = boardDataRef.current;

      // Cancel any pending debounced update
      if (pendingEditTimersRef.current[taskId]) {
        clearTimeout(pendingEditTimersRef.current[taskId]);
        delete pendingEditTimersRef.current[taskId];
      }
      delete pendingUpdatesRef.current[taskId];

      const next: BoardType = {
        ...snapshot,
        columns: snapshot.columns.map((col) => ({
          ...col,
          tasks: col.tasks.filter((t) => t.id !== taskId),
        })),
      };
      boardDataRef.current = next;
      setBoardData(next);
      setSelectedTask(null);

      try {
        const res = await tasksApi.delete(taskId);
        if (!res?.success) throw new Error(res?.message || 'Failed to delete task');
      } catch (err: any) {
        boardDataRef.current = snapshot;
        setBoardData(snapshot);
        showError(err?.message || 'Failed to delete task.');
      } finally {
        setDeletingItem(false);
        setConfirmAction(null);
      }
    } else {
      const colId = confirmAction.id;
      const snapshot = boardDataRef.current;

      const next: BoardType = {
        ...snapshot,
        columns: snapshot.columns.filter((c) => c.id !== colId),
      };
      boardDataRef.current = next;
      setBoardData(next);

      try {
        const res = await boardApi.deleteColumn(colId);
        if (!res?.success) throw new Error(res?.message || 'Failed to delete column');
      } catch (err: any) {
        boardDataRef.current = snapshot;
        setBoardData(snapshot);
        showError(err?.message || 'Failed to delete column.');
      } finally {
        setDeletingItem(false);
        setConfirmAction(null);
      }
    }
  };

  const updateColumnTitle = async (colId: string, newTitle: string) => {
    const snapshot = boardDataRef.current;
    const next: BoardType = {
      ...snapshot,
      columns: snapshot.columns.map((c) => (c.id === colId ? { ...c, title: newTitle } : c)),
    };
    boardDataRef.current = next;
    setBoardData(next);

    try {
      const res = await boardApi.updateColumn(colId, { title: newTitle });
      if (!res?.success) throw new Error(res?.message || 'Failed to rename column');
    } catch (err: any) {
      boardDataRef.current = snapshot;
      setBoardData(snapshot);
      showError(err?.message || 'Failed to rename column.');
    }
  };

  const handleCreateColumnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newColumnTitle.trim();
    if (!title) return;

    setCreatingColumn(true);
    try {
      const res = await boardApi.addColumn(title, newColumnColor);
      if (!res?.success || !res?.data) {
        throw new Error(res?.message || 'Failed to create column');
      }
      const createdId = String(res.data.columnId || res.data.id);
      setBoardData((prev) => {
        if (prev.columns.some((c) => c.id === createdId)) return prev;
        const next: BoardType = {
          ...prev,
          columns: [
            ...prev.columns,
            {
              id: createdId,
              title: res.data.title,
              color: res.data.color || newColumnColor,
              tasks: [],
            },
          ],
        };
        boardDataRef.current = next;
        return next;
      });
      setNewColumnTitle('');
      setNewColumnColor(COLUMN_COLORS[0]);
      setIsNewColumnModalOpen(false);
    } catch (err: any) {
      showError(err?.message || 'Failed to create column.');
    } finally {
      setCreatingColumn(false);
    }
  };

  const priorityColors: Record<string, string> = {
    High: 'bg-red-500/15 text-red-400 border-red-500/20',
    Medium: 'bg-amber-500/15 text-amber-400 border-amber-500/20',
    Low: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20',
  };

  if (loadingBoard) {
    return (
      <section className="max-w-full px-4 sm:px-6 overflow-x-auto flex items-stretch gap-4 sm:gap-5 pb-8 min-h-[60dvh] lg:h-[calc(100dvh-235px)] mt-3">
        {[1, 2, 3, 4].map((n) => (
          <div
            key={n}
            className="kanban-column shrink-0 h-full bg-[#151722]/80 border border-white/[0.06] rounded-2xl p-3 space-y-3 animate-pulse"
          >
            <div className="h-6 w-32 rounded-lg bg-white/10" />
            <div className="h-24 rounded-xl bg-white/5" />
            <div className="h-24 rounded-xl bg-white/5" />
          </div>
        ))}
      </section>
    );
  }

  return (
    <>
      {boardError && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 mt-2">
          <div className="px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-medium flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px]">error</span>
              <span>{boardError}</span>
            </div>
            <button onClick={() => setBoardError(null)} className="text-gray-400 hover:text-white">
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <section className="max-w-full px-4 sm:px-6 overflow-x-auto custom-scrollbar flex items-stretch gap-4 sm:gap-5 pb-8 min-h-[520px] lg:h-[calc(100dvh-235px)] mt-3">
          {boardData.columns.map((col) => {
            const filteredTasks = col.tasks.filter((t) =>
              t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
              (t.description || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
              (t.assignee || '').toLowerCase().includes(searchQuery.toLowerCase())
            );
            return (
              <ColumnComponent
                key={col.id}
                id={col.id}
                title={col.title}
                color={col.color}
                tasks={filteredTasks}
                employees={employees}
                onAddTask={(colId) => {
                  setInitialColumnForNewTask(colId);
                  setIsNewTaskModalOpen(true);
                }}
                onTaskClick={(task) => {
                  setSelectedTask(task);
                  setSavingDetail('idle');
                }}
                onTitleChange={(newTitle) => updateColumnTitle(col.id, newTitle)}
                onDeleteColumn={() =>
                  setConfirmAction({
                    type: 'column',
                    id: col.id,
                    label: col.title,
                  })
                }
              />
            );
          })}

          {/* Add Column */}
          <button
            id="new-column-btn"
            type="button"
            onClick={() => {
              setNewColumnTitle('');
              setNewColumnColor(COLUMN_COLORS[0]);
              setIsNewColumnModalOpen(true);
            }}
            className="kanban-column flex flex-col items-center justify-center h-40 border-2 border-dashed border-white/10 hover:border-indigo-500/40 rounded-2xl bg-white/[0.015] opacity-65 hover:opacity-100 transition-all shrink-0 cursor-pointer gap-2 text-gray-400 hover:text-white"
          >
            <span className="material-symbols-outlined text-[32px]">add_circle</span>
            <span className="text-sm font-medium">New Column</span>
          </button>
        </section>

        <DragOverlay>
          {activeTask ? <TaskCard task={activeTask} employees={employees} /> : null}
        </DragOverlay>
      </DndContext>

      {isNewTaskModalOpen && (
        <NewTaskModal
          columns={boardData.columns}
          initialColumnId={initialColumnForNewTask}
          employees={employees}
          onClose={() => setIsNewTaskModalOpen(false)}
          onCreate={handleCreateTask}
        />
      )}

      {/* New Column Modal */}
      {isNewColumnModalOpen && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creatingColumn) setIsNewColumnModalOpen(false);
          }}
        >
          <div className="w-full max-w-sm bg-[#181a26] border border-white/10 rounded-2xl p-5 sm:p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-white/5 mb-4">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span className="material-symbols-outlined text-indigo-400 text-[20px]">view_column</span>
                New Column
              </h3>
              <button
                onClick={() => setIsNewColumnModalOpen(false)}
                className="text-gray-400 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <form onSubmit={handleCreateColumnSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  Column Title *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newColumnTitle}
                  onChange={(e) => setNewColumnTitle(e.target.value)}
                  placeholder="e.g. QA Testing"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500/60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                  Accent Color
                </label>
                <div className="flex gap-2 flex-wrap">
                  {COLUMN_COLORS.map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => setNewColumnColor(col)}
                      style={{ backgroundColor: col }}
                      className={`w-7 h-7 rounded-lg transition-transform ${
                        newColumnColor === col ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewColumnModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingColumn}
                  className="px-5 py-2 bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-600 hover:to-violet-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold transition-all shadow-lg shadow-indigo-500/20"
                >
                  {creatingColumn ? 'Adding...' : 'Add Column'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-[350] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingItem) setConfirmAction(null);
          }}
        >
          <div className="w-full max-w-sm bg-[#181a26] border border-white/10 rounded-2xl p-6 shadow-2xl animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/15 text-red-400 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined">delete_forever</span>
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  Delete {confirmAction.type === 'task' ? 'Task' : 'Column'}?
                </h3>
                <p className="text-xs text-gray-400 truncate max-w-[230px]">{confirmAction.label}</p>
              </div>
            </div>
            <p className="text-xs text-gray-400 leading-relaxed mb-5">
              {confirmAction.type === 'column'
                ? 'This will remove the column and all tasks inside it across connected team members.'
                : 'This action cannot be undone and removes the task for all team members.'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={deletingItem}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-300 bg-white/5 hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deletingItem}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-50"
              >
                {deletingItem ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Task Detail Modal */}
      {selectedTask && (
        <div
          className="fixed inset-0 z-[200] flex justify-end bg-black/60 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSelectedTask();
          }}
        >
          <div className="w-full max-w-xl bg-[#181a26] border-l border-white/10 h-full overflow-y-auto animate-in slide-in-from-right duration-300 flex flex-col">
            {/* Modal Header */}
            <div className="sticky top-0 bg-[#181a26]/95 backdrop-blur-md z-10 border-b border-white/5 px-4 sm:px-6 py-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <select
                  value={selectedTask.priority}
                  onChange={(e) =>
                    updateSelectedTask({ priority: e.target.value as 'Low' | 'Medium' | 'High' })
                  }
                  className={`px-3 py-1 rounded-full text-xs font-bold outline-none cursor-pointer border ${
                    priorityColors[selectedTask.priority] || 'bg-indigo-500/15 text-indigo-400 border-indigo-500/20'
                  }`}
                >
                  <option value="Low">🟢 Low Priority</option>
                  <option value="Medium">🟡 Medium Priority</option>
                  <option value="High">🔴 High Priority</option>
                </select>
                <span className="text-gray-500 text-xs font-mono truncate">
                  TASK-{selectedTask.id.slice(-6).toUpperCase()}
                </span>
                {savingDetail === 'saving' && (
                  <span className="text-[11px] text-indigo-400">Saving...</span>
                )}
                {savingDetail === 'saved' && (
                  <span className="text-[11px] text-emerald-400 flex items-center gap-0.5">
                    <span className="material-symbols-outlined text-[13px]">check</span>
                    Saved
                  </span>
                )}
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button
                  onClick={() =>
                    setConfirmAction({
                      type: 'task',
                      id: selectedTask.id,
                      label: selectedTask.title,
                    })
                  }
                  className="material-symbols-outlined text-red-400 hover:bg-red-500/10 p-2 rounded-lg transition-colors"
                  title="Delete"
                >
                  delete
                </button>
                <button
                  onClick={closeSelectedTask}
                  className="material-symbols-outlined text-gray-400 hover:text-white hover:bg-white/5 p-2 rounded-lg transition-colors"
                >
                  close
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="p-4 sm:p-6 space-y-5 flex-1">
              {/* Title input */}
              <div>
                <label className="text-xs font-bold uppercase text-gray-400 tracking-wider">Title</label>
                <input
                  type="text"
                  value={selectedTask.title}
                  onChange={(e) => updateSelectedTask({ title: e.target.value }, { debounce: true })}
                  onBlur={() => flushTaskUpdate(selectedTask.id)}
                  className="w-full bg-transparent text-lg sm:text-xl font-bold text-white border-b border-white/10 focus:border-indigo-500 focus:outline-none pb-2 mt-1"
                />
              </div>

              {/* Status / Column Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold uppercase text-gray-400 tracking-wider">Column / Status</label>
                  <select
                    value={selectedTask.columnId}
                    onChange={(e) => updateSelectedTask({ columnId: e.target.value })}
                    className="w-full bg-[#1d1f2d] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500/50 mt-1 cursor-pointer"
                  >
                    {boardData.columns.map((c) => (
                      <option key={c.id} value={c.id}>{c.title}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold uppercase text-gray-400 tracking-wider">Assignee</label>
                  <select
                    value={selectedTask.assigneeId || ''}
                    onChange={(e) => {
                      const empId = e.target.value;
                      const emp = employees.find((item) => item.id === empId);
                      if (emp) {
                        updateSelectedTask({ assigneeId: emp.id, assignee: emp.name });
                      } else {
                        updateSelectedTask({ assigneeId: null, assignee: null });
                      }
                    }}
                    className="w-full bg-[#1d1f2d] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500/50 mt-1 cursor-pointer"
                  >
                    <option value="">Unassigned</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>{emp.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Assignee Email Notification note */}
              {selectedTask.assignee && (
                <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-xs text-indigo-300 flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] shrink-0">email</span>
                  <span>
                    Assigned to <strong>{selectedTask.assignee}</strong>. Real-time email alert is dispatched on assignment.
                  </span>
                </div>
              )}

              {/* Description */}
              <div>
                <label className="text-xs font-bold uppercase text-gray-400 tracking-wider">Description</label>
                <textarea
                  value={selectedTask.description || ''}
                  onChange={(e) => updateSelectedTask({ description: e.target.value }, { debounce: true })}
                  onBlur={() => flushTaskUpdate(selectedTask.id)}
                  rows={4}
                  className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-white focus:outline-none focus:border-indigo-500/50 mt-1 resize-none"
                  placeholder="Add a more detailed description..."
                />
              </div>

              {/* Due Date & Points */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold uppercase text-gray-400 tracking-wider">Due Date</label>
                  <input
                    type="date"
                    value={selectedTask.dueDate || ''}
                    onChange={(e) => updateSelectedTask({ dueDate: e.target.value || undefined })}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500/50 mt-1"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold uppercase text-gray-400 tracking-wider">Story Points</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={selectedTask.storyPoints ?? 3}
                    onChange={(e) => {
                      const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                      updateSelectedTask({ storyPoints: val }, { debounce: true });
                    }}
                    onBlur={() => flushTaskUpdate(selectedTask.id)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500/50 mt-1"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
