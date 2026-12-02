const http = require('http');

// Helper to make HTTP requests
function request(options, data = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          resolve({ status: res.statusCode, data: parsed });
        } catch {
          resolve({ status: res.statusCode, text: body });
        }
      });
    });

    req.on('error', (err) => reject(err));
    if (data) {
      req.write(typeof data === 'string' ? data : JSON.stringify(data));
    }
    req.end();
  });
}

async function runTests() {
  console.log('🧪 Starting SprintSync Backend & Real-time API Tests...\n');
  const port = 5000;

  // 1. Health Check
  console.log('1️⃣ Testing Health Check...');
  const health = await request({
    hostname: '127.0.0.1',
    port,
    path: '/api/health',
    method: 'GET',
  });
  console.log('   Health response:', health.status, health.data);

  // 2. Auth Login (Admin)
  console.log('\n2️⃣ Testing Admin Authentication Login...');
  const login = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    },
    { email: 'admin@admin.com', password: 'admin@1234' }
  );
  console.log('   Login status:', login.status);
  console.log('   Authenticated as:', login.data?.user?.name, `(${login.data?.user?.email})`);
  const token = login.data?.token;

  if (!token) {
    throw new Error('Failed to obtain JWT token!');
  }

  // 3. Real-time Sprints Creation & Deletion
  console.log('\n3️⃣ Testing Sprint Creation (Feature 1)...');
  const sprintRes = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/sprints',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      name: 'Sprint 15 - Performance & WebSockets',
      goal: 'Achieve zero-lag real-time collaboration with Socket.IO',
      status: 'active',
    }
  );
  console.log('   Sprint Created:', sprintRes.data?.data?.name, `[ID: ${sprintRes.data?.data?._id || sprintRes.data?.data?.id}]`);
  const createdSprintId = sprintRes.data?.data?._id || sprintRes.data?.data?.id;

  console.log('\n   Testing Sprint Deletion in Real-time...');
  const delSprintRes = await request({
    hostname: '127.0.0.1',
    port,
    path: `/api/sprints/${createdSprintId}`,
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log('   Sprint Deleted successfully:', delSprintRes.data?.message);

  // 4. Real-time Employee Setup with Email & Confirmation (Feature 2)
  console.log('\n4️⃣ Testing Employee Setup & Email Invitation (Feature 2)...');
  const inviteRes = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/employees/invite',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      name: 'Jordan Hayes',
      email: 'jordan.hayes@sprintsync.io',
      role: 'Staff Systems Engineer',
      department: 'Engineering',
      avatarColor: '#14b8a6',
    }
  );
  console.log('   Employee Invite status:', inviteRes.status);
  console.log('   Employee status:', inviteRes.data?.data?.status);
  console.log('   Confirmation Link:', inviteRes.data?.confirmationLink);

  const tokenMatch = inviteRes.data?.confirmationLink?.match(/token=([a-f0-9]+)/);
  const inviteToken = tokenMatch ? tokenMatch[1] : null;

  if (inviteToken) {
    console.log('   Verifying Confirmation Token...');
    const verifyRes = await request({
      hostname: '127.0.0.1',
      port,
      path: `/api/employees/verify-invite?token=${inviteToken}`,
      method: 'GET',
    });
    console.log('   Verification response:', verifyRes.data?.employee?.name, verifyRes.data?.employee?.email);

    console.log('   Confirming Account & Setting Password...');
    const confirmRes = await request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/employees/confirm-invite',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { token: inviteToken, password: 'securePassword123!' }
    );
    console.log('   Account Confirmed:', confirmRes.data?.message);
    console.log('   New User Auth Token generated:', Boolean(confirmRes.data?.token));
  }

  // 5. Real-time Task Assignment, Move & Persistence across Board Refetches
  console.log('\n5️⃣ Testing Task Creation, Move, Reorder & Persistence...');
  const sprint2Res = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/sprints',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      name: 'Sprint 16 - Drag & Persistence Verification',
      goal: 'Verify cross-column moves and ordering persist across board reloads',
      status: 'active',
    }
  );
  const activeSprintId = sprint2Res.data?.data?._id || sprint2Res.data?.data?.id;
  if (!activeSprintId) throw new Error('Failed to create active test sprint');

  const taskRes = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/tasks',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      title: 'Implement Multi-Region Replication for Database',
      description: 'Set up cross-region read replicas with automatic failover.',
      priority: 'High',
      assignee: 'Jordan Hayes',
      category: 'DevOps',
      columnId: 'col-backlog',
      dueDate: '2026-11-28',
      storyPoints: 8,
      sprintId: activeSprintId,
    }
  );
  const task1Id = taskRes.data?.data?._id || taskRes.data?.data?.id;
  console.log('   Task 1 Created:', taskRes.data?.data?.title, `[ID: ${task1Id}]`);

  const task2Res = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/tasks',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      title: 'Add Automated Health Probes',
      priority: 'Medium',
      assignee: 'Jordan Hayes',
      columnId: 'col-inprogress',
      sprintId: activeSprintId,
    }
  );
  const task2Id = task2Res.data?.data?._id || task2Res.data?.data?.id;
  console.log('   Task 2 Created:', task2Res.data?.data?.title, `[ID: ${task2Id}]`);

  // Move Task 1 from col-backlog -> col-inprogress at index 0 (before Task 2)
  const moveRes = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: `/api/tasks/${task1Id}/move`,
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    {
      columnId: 'col-inprogress',
      order: 0,
      orderedTaskIds: [task1Id, task2Id],
    }
  );
  if (moveRes.status !== 200 || !moveRes.data?.success) {
    throw new Error(`PATCH /api/tasks/${task1Id}/move failed: ${JSON.stringify(moveRes)}`);
  }

  // Re-fetch board (simulating full page refresh) and verify persistence + order
  const boardAfterMove = await request({
    hostname: '127.0.0.1',
    port,
    path: `/api/board?sprintId=${activeSprintId}`,
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const cols1 = boardAfterMove.data?.data?.columns || [];
  const backlogCol = cols1.find((c) => c.id === 'col-backlog');
  const inProgressCol = cols1.find((c) => c.id === 'col-inprogress');
  if (!inProgressCol || inProgressCol.tasks.length !== 2 || inProgressCol.tasks[0].id !== task1Id || inProgressCol.tasks[1].id !== task2Id) {
    throw new Error(`Task move/order did not persist on board reload! InProgress: ${JSON.stringify(inProgressCol?.tasks)}`);
  }
  if (backlogCol.tasks.some((t) => t.id === task1Id)) {
    throw new Error('Task 1 still present in source col-backlog after move!');
  }
  console.log('   Task 1 moved to col-inprogress[0] & verified on board refresh ✅');

  // Move Task 1 via PUT /api/tasks/:id (Task Detail modal column change) to col-done
  const putMoveRes = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: `/api/tasks/${task1Id}`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    { columnId: 'col-done', priority: 'Low' }
  );
  if (putMoveRes.status !== 200 || putMoveRes.data?.data?.columnId !== 'col-done') {
    throw new Error(`PUT /api/tasks/${task1Id} columnId update failed`);
  }

  // Re-fetch board again to confirm col-done persistence
  const boardAfterPut = await request({
    hostname: '127.0.0.1',
    port,
    path: `/api/board?sprintId=${activeSprintId}`,
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const doneCol = (boardAfterPut.data?.data?.columns || []).find((c) => c.id === 'col-done');
  if (!doneCol || !doneCol.tasks.some((t) => t.id === task1Id && t.priority === 'Low')) {
    throw new Error('Task 1 PUT columnId update did not persist on board reload!');
  }
  console.log('   Task 1 moved to col-done via PUT & verified on board refresh ✅');

  // Verify Employee Task Stats synced live
  const empListRes = await request({
    hostname: '127.0.0.1',
    port,
    path: '/api/employees',
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const jordan = (empListRes.data?.data || []).find((e) => e.email === 'jordan.hayes@sprintsync.io');
  if (!jordan || jordan.tasksCompleted !== 1 || jordan.tasksInProgress !== 1 || jordan.completionRate !== 50) {
    throw new Error(`Employee task stats out of sync: ${JSON.stringify(jordan)}`);
  }
  console.log(`   Employee stats synced live (Done: ${jordan.tasksCompleted}, Active: ${jordan.tasksInProgress}, Rate: ${jordan.completionRate}%) ✅`);

  // Verify Custom Column Add, Rename, and Delete (with task cleanup)
  const addColRes = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: '/api/board/columns',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    { title: 'QA Staging', color: '#06b6d4' }
  );
  const customColId = addColRes.data?.data?.columnId;
  if (!customColId) throw new Error('Failed to create custom column');

  const renameColRes = await request(
    {
      hostname: '127.0.0.1',
      port,
      path: `/api/board/columns/${customColId}`,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    { title: 'QA Verified' }
  );
  if (renameColRes.data?.data?.title !== 'QA Verified') throw new Error('Failed to rename column');

  const delColRes = await request({
    hostname: '127.0.0.1',
    port,
    path: `/api/board/columns/${customColId}`,
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (delColRes.status !== 200 || !delColRes.data?.success) throw new Error('Failed to delete custom column');
  console.log('   Custom column create/rename/delete verified ✅');

  // Cleanup test sprint & employee so state stays clean
  await request({
    hostname: '127.0.0.1',
    port,
    path: `/api/sprints/${activeSprintId}`,
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  await request({
    hostname: '127.0.0.1',
    port,
    path: `/api/employees/${jordan._id || jordan.id}`,
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });

  // Check Email Outbox
  console.log('\n   Verifying Nodemailer Outbox...');
  const outboxRes = await request({
    hostname: '127.0.0.1',
    port,
    path: '/api/notifications/dev-emails',
    method: 'GET',
  });
  console.log(`   Total Emails Dispatched in session: ${outboxRes.data?.data?.length}`);
  outboxRes.data?.data?.slice(0, 3).forEach((mail, idx) => {
    console.log(`     [Email ${idx + 1}] To: ${mail.to} | Subject: ${mail.subject}`);
  });

  // Check In-App Notifications
  console.log('\n   Verifying In-App Notifications...');
  const notifRes = await request({
    hostname: '127.0.0.1',
    port,
    path: '/api/notifications',
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log(`   Total Notifications: ${notifRes.data?.count}`);
  notifRes.data?.data?.slice(0, 2).forEach((n) => {
    console.log(`     [Notification] ${n.title}: ${n.message}`);
  });

  console.log('\n✅ ALL BACKEND AND REAL-TIME TESTS PASSED SUCCESSFULLY!\n');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ Test failed with error:', err);
  process.exit(1);
});

