import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, getDocs
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDk4w6pcaOUOe7ztYf7wC5ZZLcM0RvZqRo",
  authDomain: "student-problem-62397.firebaseapp.com",
  projectId: "student-problem-62397",
  storageBucket: "student-problem-62397.firebasestorage.app",
  messagingSenderId: "979988328196",
  appId: "1:979988328196:web:7de8be6510c0b30d5cea51"
};
const fbApp = initializeApp(firebaseConfig);
const db = getFirestore(fbApp);

const CLOUDINARY_CLOUD_NAME = "h1w7h9jc";
const CLOUDINARY_UPLOAD_PRESET = "Student_Problem";
const MAX_IMAGE_MB = 5;
async function uploadImage(file){
  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
    method: 'POST',
    body: formData
  });
  if(!res.ok) throw new Error('رفع الصورة فشل');
  const data = await res.json();
  return data.secure_url;
}

const ADMIN_PASSWORD = "admin123"; // غيّرها لو حبيت
const LS_STUDENT_KEY = "tasupport_student_id";
const LS_TA_KEY = "tasupport_ta_id";

let config = { courses: [] };
let tas = [];
let students = [];
let tickets = [];
let visits = [];
let currentTab = "student";
let studentSubtab = "new";        // 'new' | 'mine'  (when logged in)
let studentAuthMode = "login";    // 'login' | 'signup' (when logged out)
let taAuthMode = "login";         // 'login' | 'signup' (when logged out)
let selectedTaId = null;
let selectedStudentId = null;
let adminAuthed = false;
let taFilterCourse = "";
let taReplyImageFiles = {}; // ticketId -> File (pending upload, attached to next reply)
let myVisitRequestIds = {}; // taId -> visit request id (this browser session, on the availability page)

const panel = document.getElementById("panel");
const ledgerStamp = document.getElementById("ledgerStamp");

// ---------- storage helpers (Firestore) ----------
async function loadConfig(){
  try{
    const snap = await getDoc(doc(db, "meta", "config"));
    if(snap.exists()) config = snap.data();
    else config = { courses: [] };
  }catch(e){ console.error("loadConfig failed", e); }
}
async function saveConfig(){
  try{
    await setDoc(doc(db, "meta", "config"), config);
  }catch(e){ console.error("saveConfig failed", e); throw e; }
}
async function loadTickets(){
  try{
    const snap = await getDocs(collection(db, "tickets"));
    tickets = snap.docs.map(d => d.data());
  }catch(e){ console.error("loadTickets failed", e); }
}
async function addTicketDoc(ticket){
  await setDoc(doc(db, "tickets", ticket.id), ticket);
}
async function updateTicketDoc(ticketId, patch){
  await updateDoc(doc(db, "tickets", ticketId), patch);
}
async function loadTAs(){
  try{
    const snap = await getDocs(collection(db, "tas"));
    tas = snap.docs.map(d => d.data());
  }catch(e){ console.error("loadTAs failed", e); }
}
async function addTaDoc(ta){ await setDoc(doc(db, "tas", ta.id), ta); }
async function updateTaDoc(taId, patch){ await updateDoc(doc(db, "tas", taId), patch); }
async function deleteTaDoc(taId){ await deleteDoc(doc(db, "tas", taId)); }
async function loadStudents(){
  try{
    const snap = await getDocs(collection(db, "students"));
    students = snap.docs.map(d => d.data());
  }catch(e){ console.error("loadStudents failed", e); }
}
async function addStudentDoc(student){ await setDoc(doc(db, "students", student.id), student); }
async function loadVisits(){
  try{
    const snap = await getDocs(collection(db, "visits"));
    visits = snap.docs.map(d => d.data());
  }catch(e){ console.error("loadVisits failed", e); }
}
async function addVisitDoc(visit){ await setDoc(doc(db, "visits", visit.id), visit); }
async function updateVisitDoc(visitId, patch){ await updateDoc(doc(db, "visits", visitId), patch); }

// ---------- password hashing (SHA-256, client-side) ----------
async function hashPassword(pw){
  const enc = new TextEncoder().encode(pw);
  const buf = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
}

function genId(prefix){
  return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
}
function genTicketCode(){
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "";
  for(let i=0;i<4;i++) c += chars[Math.floor(Math.random()*chars.length)];
  return "TCK-" + c;
}
function fmtDate(iso){
  try{ return new Date(iso).toLocaleString('ar-EG', {dateStyle:'medium', timeStyle:'short'}); }
  catch(e){ return iso; }
}
function esc(s){
  const d = document.createElement('div'); d.innerText = s == null ? "" : s; return d.innerHTML;
}
function isValidEmail(e){
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}
function icon(name){
  const icons = {
    refresh:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5"/></svg>',
    copy:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  };
  return icons[name] || '';
}
const YEAR_LABELS = { "1":"الفرقة الأولى", "2":"الفرقة الثانية", "3":"الفرقة الثالثة", "4":"الفرقة الرابعة" };
function yearLabel(y){ return YEAR_LABELS[y] || "بدون سنة"; }

// ---------- role routing (fixed by link, no switching) ----------
function getRole(){
  const h = location.hash.replace('#','').toLowerCase();
  if(h === 'ta') return 'ta';
  if(h === 'admin') return 'admin';
  if(h === 'availability') return 'availability';
  return 'student';
}
const ROLE_INFO = {
  student:      { title:'سجل المتابعة الأكاديمي', sub:'بلّغ المعيد بمشكلتك، وتابع الرد من هنا', stamp:'بوابة الطلاب' },
  ta:           { title:'بوابة المعيدين', sub:'شوف الأسئلة اللي بعتهالك الطلاب وردّ عليها', stamp:'بوابة المعيدين' },
  admin:        { title:'لوحة الإدارة', sub:'إدارة المواد والمعيدين', stamp:'لوحة الإدارة' },
  availability: { title:'تواجد المعيدين', sub:'شوف مين موجود دلوقتي، واطلب إذن تيجي', stamp:'صفحة التواجد' },
};

// ---------- render root ----------
function render(){
  const info = ROLE_INFO[currentTab];
  document.getElementById('pageTitle').textContent = info.title;
  document.getElementById('pageSub').textContent = info.sub;
  ledgerStamp.textContent = info.stamp;

  if(currentTab === 'student') renderStudent();
  else if(currentTab === 'ta') renderTA();
  else if(currentTab === 'availability') renderAvailability();
  else renderAdmin();
}

// ===================== STUDENT =====================
function renderStudent(){
  if(!selectedStudentId){ stopPolling(); renderStudentAuth(); return; }
  renderStudentDashboard();
  ensureNotificationPermission().then(granted=>{
    if(granted) startStudentPolling(selectedStudentId);
  });
}

function renderStudentAuth(){
  panel.innerHTML = `
    <div class="subtabs">
      <button id="saLogin" class="${studentAuthMode==='login'?'active':''}">تسجيل الدخول</button>
      <button id="saSignup" class="${studentAuthMode==='signup'?'active':''}">حساب جديد</button>
    </div>
    <div id="studentAuthBody"></div>
  `;
  document.getElementById('saLogin').onclick = ()=>{ studentAuthMode='login'; renderStudentAuth(); };
  document.getElementById('saSignup').onclick = ()=>{ studentAuthMode='signup'; renderStudentAuth(); };

  const body = document.getElementById('studentAuthBody');
  if(studentAuthMode === 'login'){
    body.innerHTML = `
      <h2 class="section-title">تسجيل الدخول</h2>
      <p class="section-sub">ادخل بإيميلك وكلمة السر</p>
      <div class="login-box">
        <label style="text-align:right;">الإيميل</label>
        <input type="text" id="stuLoginEmail" placeholder="example@email.com">
        <label style="text-align:right;">كلمة السر</label>
        <input type="password" id="stuLoginPass" placeholder="كلمة السر">
        <button class="btn" id="stuLoginBtn">دخول</button>
        <div id="stuLoginMsg"></div>
      </div>
    `;
    const doLogin = async ()=>{
      const email = document.getElementById('stuLoginEmail').value.trim().toLowerCase();
      const pass = document.getElementById('stuLoginPass').value;
      const msg = document.getElementById('stuLoginMsg');
      if(!email || !pass){ msg.innerHTML = `<div class="msg-inline err">اكتب الإيميل وكلمة السر</div>`; return; }
      const btn = document.getElementById('stuLoginBtn');
      btn.disabled = true; btn.textContent = "جاري الدخول...";
      await loadStudents();
      const hash = await hashPassword(pass);
      const match = students.find(s => s.email === email && s.password === hash);
      btn.disabled = false; btn.textContent = "دخول";
      if(!match){ msg.innerHTML = `<div class="msg-inline err">الإيميل أو كلمة السر غلط</div>`; return; }
      selectedStudentId = match.id;
      localStorage.setItem(LS_STUDENT_KEY, match.id);
      studentSubtab = 'new';
      render();
    };
    document.getElementById('stuLoginBtn').onclick = doLogin;
    document.getElementById('stuLoginPass').addEventListener('keydown', e=>{ if(e.key==='Enter') doLogin(); });
  } else {
    body.innerHTML = `
      <h2 class="section-title">حساب جديد</h2>
      <p class="section-sub">اعمل حساب عشان تبعت مشاكلك وتتابعها بسهولة</p>
      <div class="login-box">
        <label style="text-align:right;">الاسم</label>
        <input type="text" id="stuSignName" placeholder="اسمك بالكامل">
        <label style="text-align:right;">الإيميل</label>
        <input type="text" id="stuSignEmail" placeholder="example@email.com">
        <label style="text-align:right;">كلمة السر</label>
        <input type="password" id="stuSignPass" placeholder="6 أحرف على الأقل">
        <button class="btn" id="stuSignBtn">إنشاء الحساب</button>
        <div id="stuSignMsg"></div>
      </div>
    `;
    document.getElementById('stuSignBtn').onclick = async ()=>{
      const name = document.getElementById('stuSignName').value.trim();
      const email = document.getElementById('stuSignEmail').value.trim().toLowerCase();
      const pass = document.getElementById('stuSignPass').value;
      const msg = document.getElementById('stuSignMsg');
      if(!name || !email || !pass){ msg.innerHTML = `<div class="msg-inline err">لازم تملأ كل الخانات</div>`; return; }
      if(!isValidEmail(email)){ msg.innerHTML = `<div class="msg-inline err">اكتب إيميل صحيح</div>`; return; }
      if(pass.length < 6){ msg.innerHTML = `<div class="msg-inline err">كلمة السر لازم 6 أحرف على الأقل</div>`; return; }
      const btn = document.getElementById('stuSignBtn');
      btn.disabled = true; btn.textContent = "جاري الإنشاء...";
      await loadStudents();
      if(students.some(s=>s.email===email)){
        msg.innerHTML = `<div class="msg-inline err">فيه حساب بالإيميل ده خلاص، جرب تسجل دخول</div>`;
        btn.disabled = false; btn.textContent = "إنشاء الحساب";
        return;
      }
      const hash = await hashPassword(pass);
      const student = { id: genId('s'), name, email, password: hash, createdAt: new Date().toISOString() };
      try{
        await addStudentDoc(student);
        students.push(student);
        selectedStudentId = student.id;
        localStorage.setItem(LS_STUDENT_KEY, student.id);
        studentSubtab = 'new';
        render();
      }catch(e){
        msg.innerHTML = `<div class="msg-inline err">حصل خطأ، حاول تاني</div>`;
        btn.disabled = false; btn.textContent = "إنشاء الحساب";
      }
    };
  }
}

function renderStudentDashboard(){
  const student = students.find(s=>s.id===selectedStudentId);
  if(!student){ selectedStudentId=null; localStorage.removeItem(LS_STUDENT_KEY); renderStudentAuth(); return; }

  panel.innerHTML = `
    <div class="row-top" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
      <h2 class="section-title" style="margin:0;">أهلاً، ${esc(student.name)}</h2>
      <button class="btn secondary small" id="stuLogout" style="margin-top:0;">تسجيل خروج</button>
    </div>
    <div class="subtabs">
      <button id="stNew" class="${studentSubtab==='new'?'active':''}">مشكلة جديدة</button>
      <button id="stMine" class="${studentSubtab==='mine'?'active':''}">مشاكلي</button>
    </div>
    <div id="studentBody"></div>
  `;
  document.getElementById('stuLogout').onclick = ()=>{
    stopPolling(); selectedStudentId = null; localStorage.removeItem(LS_STUDENT_KEY); render();
  };
  document.getElementById('stNew').onclick = ()=>{ studentSubtab='new'; renderStudentDashboard(); };
  document.getElementById('stMine').onclick = ()=>{ studentSubtab='mine'; renderStudentDashboard(); };

  const body = document.getElementById('studentBody');

  if(studentSubtab === 'new'){
    if(config.courses.length === 0){
      body.innerHTML = `<div class="empty-state">لسه مفيش مواد مضافة. لازم الإدارة تضيف المواد الأول.</div>`;
      return;
    }
    let studentImageFile = null;
    body.innerHTML = `
      <h2 class="section-title">ابعت مشكلتك</h2>
      <p class="section-sub">اختار المادة والمعيد، واكتب مشكلتك بالتفصيل عشان يقدر يساعدك بسرعة</p>

      <label>السنة الدراسية</label>
      <select id="yearSelect">
        <option value="">اختار السنة</option>
        ${Object.entries(YEAR_LABELS).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}
      </select>

      <label>المادة</label>
      <select id="courseSelect" disabled>
        <option value="">اختار السنة الأول</option>
      </select>

      <label>المعيد</label>
      <select id="taSelect" disabled>
        <option value="">اختار المادة الأول</option>
      </select>

      <label>أهمية المشكلة</label>
      <select id="urgencySelect">
        <option value="normal">عادي</option>
        <option value="urgent">عاجل (محتاج رد بسرعة)</option>
      </select>

      <label>مشكلتك</label>
      <textarea id="studentMsg" placeholder="اكتب مشكلتك بالتفصيل..."></textarea>
      <div class="char-counter" id="charCounter">0 حرف (لازم 15 على الأقل)</div>

      <label>صورة (اختياري، مثلاً سكرين شوت للمشكلة)</label>
      <div class="img-attach">
        <input type="file" id="studentImgInput" accept="image/*">
        <div id="studentImgPreview"></div>
      </div>

      <button class="btn" id="submitTicket">ابعت المشكلة</button>
      <div id="submitMsgArea"></div>
      <div id="ticketResult"></div>
    `;

    const imgInput = document.getElementById('studentImgInput');
    imgInput.onchange = ()=>{
      const f = imgInput.files[0];
      if(!f) return;
      if(!f.type.startsWith('image/')){ alert('الملف لازم يكون صورة'); imgInput.value=''; return; }
      if(f.size > MAX_IMAGE_MB*1024*1024){ alert(`الصورة أكبر من ${MAX_IMAGE_MB} ميجا`); imgInput.value=''; return; }
      studentImageFile = f;
      const url = URL.createObjectURL(f);
      document.getElementById('studentImgPreview').innerHTML = `
        <div class="img-preview-wrap">
          <img src="${url}">
          <button type="button" class="img-remove-btn" id="removeStudentImgBtn">×</button>
        </div>`;
      document.getElementById('removeStudentImgBtn').onclick = ()=>{
        studentImageFile = null; imgInput.value=''; document.getElementById('studentImgPreview').innerHTML='';
      };
    };

    const msgTextarea = document.getElementById('studentMsg');
    const charCounter = document.getElementById('charCounter');
    msgTextarea.addEventListener('input', ()=>{
      const len = msgTextarea.value.trim().length;
      charCounter.textContent = `${len} حرف (لازم 15 على الأقل)`;
      charCounter.classList.toggle('ok', len >= 15);
    });

    const yearSelect = document.getElementById('yearSelect');
    const courseSelect = document.getElementById('courseSelect');
    const taSelect = document.getElementById('taSelect');

    yearSelect.onchange = ()=>{
      const y = yearSelect.value;
      taSelect.disabled = true;
      taSelect.innerHTML = `<option value="">اختار المادة الأول</option>`;
      if(!y){
        courseSelect.disabled = true;
        courseSelect.innerHTML = `<option value="">اختار السنة الأول</option>`;
        return;
      }
      const yearCourses = config.courses.filter(c=>(c.year||"1")===y);
      if(yearCourses.length===0){
        courseSelect.disabled = true;
        courseSelect.innerHTML = `<option value="">مفيش مواد في السنة دي حاليًا</option>`;
      }else{
        courseSelect.disabled = false;
        courseSelect.innerHTML = `<option value="">اختار المادة</option>` +
          yearCourses.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
      }
    };

    courseSelect.onchange = ()=>{
      const cid = courseSelect.value;
      const availableTas = tas.filter(t=>t.courseIds.includes(cid));
      if(!cid){
        taSelect.disabled = true;
        taSelect.innerHTML = `<option value="">اختار المادة الأول</option>`;
      }else if(availableTas.length === 0){
        taSelect.disabled = true;
        taSelect.innerHTML = `<option value="">مفيش معيد متعين للمادة دي حاليًا</option>`;
      }else{
        taSelect.disabled = false;
        taSelect.innerHTML = `<option value="">اختار المعيد</option>` +
          availableTas.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('');
      }
    };

    document.getElementById('submitTicket').onclick = async ()=>{
      const cid = courseSelect.value;
      const tid = taSelect.value;
      const msg = document.getElementById('studentMsg').value.trim();
      const urgency = document.getElementById('urgencySelect').value;
      const msgArea = document.getElementById('submitMsgArea');

      if(!cid || !tid || !msg){
        msgArea.innerHTML = `<div class="msg-inline err">من فضلك اختار المادة والمعيد واكتب مشكلتك</div>`;
        return;
      }
      if(msg.length < 15){
        msgArea.innerHTML = `<div class="msg-inline err">اكتب تفاصيل أكتر عن مشكلتك (15 حرف على الأقل) عشان المعيد يقدر يفهمها ويساعدك</div>`;
        return;
      }
      const btn = document.getElementById('submitTicket');
      btn.disabled = true; btn.textContent = "جاري الإرسال...";

      const ticket = {
        id: genId('tk'),
        code: genTicketCode(),
        courseId: cid,
        taId: tid,
        studentId: student.id,
        studentName: student.name,
        message: msg,
        urgency: urgency,
        imageUrl: "",
        reply: "",
        replyImageUrl: "",
        status: "pending",
        createdAt: new Date().toISOString(),
        repliedAt: null
      };
      try{
        if(studentImageFile){
          btn.textContent = "جاري رفع الصورة...";
          ticket.imageUrl = await uploadImage(studentImageFile);
          btn.textContent = "جاري الإرسال...";
        }
        tickets.push(ticket);
        await addTicketDoc(ticket);
        document.getElementById('ticketResult').innerHTML = `
          <div class="code-display">
            <div>تم إرسال مشكلتك بنجاح ✅ تقدر تتابع الرد من تاب "مشاكلي"</div>
          </div>
        `;
        yearSelect.value=""; courseSelect.innerHTML=`<option value="">اختار السنة الأول</option>`; courseSelect.disabled=true;
        taSelect.innerHTML=`<option value="">اختار المادة الأول</option>`; taSelect.disabled=true;
        document.getElementById('studentMsg').value="";
        document.getElementById('urgencySelect').value="normal";
        charCounter.textContent = "0 حرف (لازم 15 على الأقل)";
        charCounter.classList.remove('ok');
        msgArea.innerHTML = "";
        studentImageFile = null;
        imgInput.value = "";
        document.getElementById('studentImgPreview').innerHTML = "";
      }catch(e){
        msgArea.innerHTML = `<div class="msg-inline err">حصل خطأ أثناء الإرسال، حاول تاني</div>`;
      }
      btn.disabled = false; btn.textContent = "ابعت المشكلة";
    };

  } else {
    const myTickets = tickets.filter(t=>t.studentId===student.id)
      .sort((a,b)=> new Date(b.createdAt)-new Date(a.createdAt));
    body.innerHTML = `
      <div class="toolbar-row">
        <h2 class="section-title" style="margin:0;">مشاكلي</h2>
        <button class="refresh-btn" id="stuRefreshBtn">${icon('refresh')} تحديث</button>
      </div>
      <div id="myTicketsList"></div>
    `;
    document.getElementById('stuRefreshBtn').onclick = async (e)=>{
      const b = e.currentTarget;
      b.classList.add('spinning');
      await loadTickets();
      setTimeout(()=>{ renderStudentDashboard(); }, 300);
    };
    const listWrap = document.getElementById('myTicketsList');
    if(myTickets.length===0){
      listWrap.innerHTML = `<div class="empty-state">لسه ما بعتش أي مشكلة، روح تاب "مشكلة جديدة"</div>`;
    }else{
      listWrap.innerHTML = myTickets.map(t=>{
        const course = config.courses.find(c=>c.id===t.courseId);
        const ta = tas.find(x=>x.id===t.taId);
        return `
          <div class="ticket-card ${t.status==='answered'?'answered':''}">
            <div class="row-top">
              <div>
                <span class="ticket-code">${t.code}</span>
                ${t.urgency==='urgent' ? `<span class="urgent-badge">⚡ عاجل</span>` : ''}
                <div class="ticket-meta">${esc(course?course.name:'')} · المعيد: ${esc(ta?ta.name:'')} · ${fmtDate(t.createdAt)}</div>
              </div>
              <div class="stamp ${t.status==='answered'?'answered':''}">${t.status==='answered'?'تم الرد':'قيد الانتظار'}</div>
            </div>
            <div class="ticket-msg">${esc(t.message)}</div>
            ${t.imageUrl ? `<img src="${t.imageUrl}" class="ticket-image" onclick="window.open('${t.imageUrl}','_blank')" alt="صورة المشكلة">` : ''}
            ${t.reply ? `<div class="ticket-reply"><b>رد المعيد:</b><br>${esc(t.reply)}${t.replyImageUrl ? `<br><img src="${t.replyImageUrl}" class="ticket-image" onclick="window.open('${t.replyImageUrl}','_blank')" alt="صورة الرد">` : ''}</div>` : `<div class="hint">لسه المعيد ما ردش، حاول تحدّث الصفحة بعدين.</div>`}
          </div>
        `;
      }).join('');
    }
  }
}

// ===================== AVAILABILITY (public page) =====================
async function renderAvailability(){
  panel.innerHTML = `<div class="empty-state">جاري التحميل…</div>`;
  await Promise.all([loadTAs(), loadConfig(), loadVisits()]);
  drawAvailability();
}

function drawAvailability(){
  if(tas.length === 0){
    panel.innerHTML = `<div class="empty-state">لسه مفيش معيدين مسجّلين</div>`;
    return;
  }
  panel.innerHTML = `
    <div class="toolbar-row">
      <h2 class="section-title" style="margin:0;">مين موجود دلوقتي؟</h2>
      <button class="refresh-btn" id="availRefreshBtn">${icon('refresh')} تحديث</button>
    </div>
    <p class="section-sub">اضغط "اطلب الإذن" جنب اسم المعيد المتواجد عشان تسأله تقدر تيجي الأوضة ولا لأ</p>
    <div id="taRowsWrap"></div>
  `;
  document.getElementById('availRefreshBtn').onclick = async (e)=>{
    const b = e.currentTarget;
    b.classList.add('spinning');
    await Promise.all([loadTAs(), loadVisits()]);
    setTimeout(()=>{ drawAvailability(); }, 300);
  };

  const wrap = document.getElementById('taRowsWrap');
  wrap.innerHTML = tas.map(t=>{
    const myCourses = config.courses.filter(c=>t.courseIds.includes(c.id));
    const isOnline = !!t.available;
    const activeVisitId = myVisitRequestIds[t.id];
    const activeVisit = activeVisitId ? visits.find(v=>v.id===activeVisitId) : null;
    return `
      <div class="ta-row">
        <div class="ta-row-top">
          <div>
            <b>${esc(t.name)}</b>
            ${myCourses.length ? myCourses.map(c=>`<span class="tag">${esc(c.name)}</span>`).join('') : ''}
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="presence-badge ${isOnline?'online':'offline'}">
              <span class="presence-dot ${isOnline?'online':'offline'}"></span>
              ${isOnline ? 'متواجد دلوقتي' : 'مش متواجد'}
            </span>
            ${isOnline && !activeVisit ? `<button class="btn small" data-ask-ta="${t.id}" style="margin-top:0;">اطلب الإذن</button>` : ''}
          </div>
        </div>
        <div data-visit-form-wrap="${t.id}"></div>
        ${activeVisit ? renderVisitStatus(activeVisit) : ''}
      </div>
    `;
  }).join('');

  wrap.querySelectorAll('[data-ask-ta]').forEach(btn=>{
    btn.onclick = ()=>{
      const tid = btn.dataset.askTa;
      const formWrap = wrap.querySelector(`[data-visit-form-wrap="${tid}"]`);
      formWrap.innerHTML = `
        <div style="margin-top:10px;">
          <input type="text" placeholder="اسمك" data-visit-name="${tid}" style="margin-bottom:6px;">
          <input type="text" placeholder="ملاحظة (اختياري) مثلاً: سؤال سريع في تمرين 3" data-visit-note="${tid}">
          <button class="btn small" data-send-visit="${tid}">ابعت الطلب</button>
        </div>
      `;
      btn.style.display = 'none';
      formWrap.querySelector(`[data-send-visit="${tid}"]`).onclick = async ()=>{
        const nameInput = formWrap.querySelector(`[data-visit-name="${tid}"]`);
        const noteInput = formWrap.querySelector(`[data-visit-note="${tid}"]`);
        const name = nameInput.value.trim();
        if(!name){ nameInput.focus(); return; }
        const sendBtn = formWrap.querySelector(`[data-send-visit="${tid}"]`);
        sendBtn.disabled = true; sendBtn.textContent = "جاري الإرسال...";
        const ta = tas.find(x=>x.id===tid);
        const visit = {
          id: genId('v'),
          taId: tid,
          taName: ta ? ta.name : '',
          studentName: name,
          note: noteInput.value.trim(),
          status: 'pending',
          createdAt: new Date().toISOString(),
          respondedAt: null
        };
        try{
          await addVisitDoc(visit);
          visits.push(visit);
          myVisitRequestIds[tid] = visit.id;
          drawAvailability();
        }catch(e){
          console.error("send visit failed", e);
          sendBtn.disabled = false; sendBtn.textContent = "ابعت الطلب";
        }
      };
    };
  });
}

function renderVisitStatus(v){
  if(v.status === 'pending'){
    return `<div class="visit-request-card">⏳ في انتظار رد المعيد... دوس "تحديث" فوق كل شوية تشوف الرد.</div>`;
  }
  if(v.status === 'approved'){
    return `<div class="visit-request-card approved">✅ المعيد وافق، اتفضل تعالى!</div>`;
  }
  return `<div class="visit-request-card declined">❌ المعيد قال إنه مش متاح دلوقتي.</div>`;
}


async function renderTA(){
  if(!selectedTaId){ stopPolling(); renderTaAuth(); return; }
  panel.innerHTML = `<div class="empty-state">جاري التحميل…</div>`;
  await loadVisits();
  renderTaDashboard();
  const granted = await ensureNotificationPermission();
  if(granted) startTaPolling(selectedTaId);
}

function renderTaAuth(){
  panel.innerHTML = `
    <div class="subtabs">
      <button id="taLoginTab" class="${taAuthMode==='login'?'active':''}">تسجيل الدخول</button>
      <button id="taSignupTab" class="${taAuthMode==='signup'?'active':''}">حساب جديد</button>
    </div>
    <div id="taAuthBody"></div>
  `;
  document.getElementById('taLoginTab').onclick = ()=>{ taAuthMode='login'; renderTaAuth(); };
  document.getElementById('taSignupTab').onclick = ()=>{ taAuthMode='signup'; renderTaAuth(); };

  const body = document.getElementById('taAuthBody');
  if(taAuthMode === 'login'){
    body.innerHTML = `
      <h2 class="section-title">دخول المعيد</h2>
      <p class="section-sub">ادخل بإيميلك وكلمة السر</p>
      <div class="login-box">
        <label style="text-align:right;">الإيميل</label>
        <input type="text" id="taLoginEmail" placeholder="example@email.com">
        <label style="text-align:right;">كلمة السر</label>
        <input type="password" id="taLoginPass" placeholder="كلمة السر">
        <button class="btn" id="taLoginBtn">دخول</button>
        <div id="taLoginMsg"></div>
      </div>
    `;
    const doLogin = async ()=>{
      const email = document.getElementById('taLoginEmail').value.trim().toLowerCase();
      const pass = document.getElementById('taLoginPass').value;
      const msg = document.getElementById('taLoginMsg');
      if(!email || !pass){ msg.innerHTML = `<div class="msg-inline err">اكتب الإيميل وكلمة السر</div>`; return; }
      const btn = document.getElementById('taLoginBtn');
      btn.disabled = true; btn.textContent = "جاري الدخول...";
      await loadTAs();
      const hash = await hashPassword(pass);
      const match = tas.find(t => t.email === email && t.password === hash);
      btn.disabled = false; btn.textContent = "دخول";
      if(!match){ msg.innerHTML = `<div class="msg-inline err">الإيميل أو كلمة السر غلط</div>`; return; }
      selectedTaId = match.id;
      localStorage.setItem(LS_TA_KEY, match.id);
      render();
    };
    document.getElementById('taLoginBtn').onclick = doLogin;
    document.getElementById('taLoginPass').addEventListener('keydown', e=>{ if(e.key==='Enter') doLogin(); });
  } else {
    body.innerHTML = `
      <h2 class="section-title">حساب جديد للمعيد</h2>
      <p class="section-sub">اعمل حسابك، وبعدين الإدارة هتربطك بالمواد اللي بتدرّسها</p>
      <div class="login-box">
        <label style="text-align:right;">الاسم</label>
        <input type="text" id="taSignName" placeholder="اسمك بالكامل">
        <label style="text-align:right;">الإيميل</label>
        <input type="text" id="taSignEmail" placeholder="example@email.com">
        <label style="text-align:right;">كلمة السر</label>
        <input type="password" id="taSignPass" placeholder="6 أحرف على الأقل">
        <button class="btn" id="taSignBtn">إنشاء الحساب</button>
        <div id="taSignMsg"></div>
      </div>
    `;
    document.getElementById('taSignBtn').onclick = async ()=>{
      const name = document.getElementById('taSignName').value.trim();
      const email = document.getElementById('taSignEmail').value.trim().toLowerCase();
      const pass = document.getElementById('taSignPass').value;
      const msg = document.getElementById('taSignMsg');
      if(!name || !email || !pass){ msg.innerHTML = `<div class="msg-inline err">لازم تملأ كل الخانات</div>`; return; }
      if(!isValidEmail(email)){ msg.innerHTML = `<div class="msg-inline err">اكتب إيميل صحيح</div>`; return; }
      if(pass.length < 6){ msg.innerHTML = `<div class="msg-inline err">كلمة السر لازم 6 أحرف على الأقل</div>`; return; }
      const btn = document.getElementById('taSignBtn');
      btn.disabled = true; btn.textContent = "جاري الإنشاء...";
      await loadTAs();
      if(tas.some(t=>t.email===email)){
        msg.innerHTML = `<div class="msg-inline err">فيه حساب بالإيميل ده خلاص، جرب تسجل دخول</div>`;
        btn.disabled = false; btn.textContent = "إنشاء الحساب";
        return;
      }
      const hash = await hashPassword(pass);
      const ta = { id: genId('t'), name, email, password: hash, courseIds: [], available: false, createdAt: new Date().toISOString() };
      try{
        await addTaDoc(ta);
        tas.push(ta);
        selectedTaId = ta.id;
        localStorage.setItem(LS_TA_KEY, ta.id);
        render();
      }catch(e){
        msg.innerHTML = `<div class="msg-inline err">حصل خطأ، حاول تاني</div>`;
        btn.disabled = false; btn.textContent = "إنشاء الحساب";
      }
    };
  }
}

function renderTaDashboard(){
  const ta = tas.find(t=>t.id===selectedTaId);
  if(!ta){ selectedTaId=null; localStorage.removeItem(LS_TA_KEY); renderTaAuth(); return; }

  const myCourses = config.courses.filter(c=> ta.courseIds.includes(c.id));
  let myTickets = tickets.filter(t=>t.taId===selectedTaId);
  if(taFilterCourse) myTickets = myTickets.filter(t=>t.courseId===taFilterCourse);

  const sortFn = (a,b)=>{
    // urgent first, then oldest first
    if((a.urgency==='urgent') !== (b.urgency==='urgent')) return a.urgency==='urgent' ? -1 : 1;
    return new Date(a.createdAt) - new Date(b.createdAt);
  };
  const pending = myTickets.filter(t=>t.status==='pending').sort(sortFn);
  const answered = myTickets.filter(t=>t.status==='answered').sort((a,b)=> new Date(b.repliedAt)-new Date(a.repliedAt));

  panel.innerHTML = `
    <div class="row-top" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
      <h2 class="section-title" style="margin:0;">أهلاً، ${esc(ta ? ta.name : '')}</h2>
      <button class="btn secondary small" id="taLogout" style="margin-top:0;">تسجيل خروج</button>
    </div>
    <div style="margin-bottom:14px;">
      <button class="presence-toggle ${ta.available?'on':''}" id="presenceToggle">
        <span class="dot"></span>
        ${ta.available ? 'أنا متواجد الأوضة دلوقتي' : 'أنا مش متواجد دلوقتي'}
      </button>
    </div>
    <div id="visitRequestsWrap"></div>
    <hr class="divider">
    <p class="section-sub">الأسئلة اللي وصلتلك من الطلاب</p>
    ${ta.courseIds.length===0 ? `<div class="empty-state">لسه الإدارة ما ربطتكش بأي مادة، كلّمهم عشان يفعّلوا حسابك.</div>` : ''}
    <div class="toolbar-row">
      <div class="stats-row" style="margin-bottom:0;">
        <div class="stat"><b>${pending.length}</b>محتاجة رد</div>
        <div class="stat"><b>${answered.length}</b>اتردّت</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <select id="taCourseFilter" class="filter-select">
          <option value="">كل المواد</option>
          ${myCourses.map(c=>`<option value="${c.id}" ${taFilterCourse===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}
        </select>
        <button class="refresh-btn" id="taRefreshBtn">${icon('refresh')} تحديث</button>
      </div>
    </div>
    <div id="taTicketsPending"></div>
    ${answered.length ? '<hr class="divider"><h2 class="section-title" style="font-size:15px;">اللي اتردّت خلاص</h2>' : ''}
    <div id="taTicketsAnswered"></div>
  `;
  document.getElementById('taLogout').onclick = ()=>{
    stopPolling(); selectedTaId = null; localStorage.removeItem(LS_TA_KEY); taFilterCourse=""; render();
  };
  document.getElementById('presenceToggle').onclick = async (e)=>{
    const btn = e.currentTarget;
    btn.disabled = true;
    const newVal = !ta.available;
    try{
      await updateTaDoc(ta.id, { available: newVal });
      ta.available = newVal;
      renderTaDashboard();
    }catch(err){ console.error("toggle presence failed", err); btn.disabled = false; }
  };

  const myVisits = visits.filter(v=>v.taId===selectedTaId).sort((a,b)=> new Date(b.createdAt)-new Date(a.createdAt));
  const pendingVisits = myVisits.filter(v=>v.status==='pending');
  const recentResolvedVisits = myVisits.filter(v=>v.status!=='pending').slice(0,4);
  const visitsWrap = document.getElementById('visitRequestsWrap');
  if(pendingVisits.length===0 && recentResolvedVisits.length===0){
    visitsWrap.innerHTML = `<div class="empty-state">مفيش حد طالب يجي الأوضة دلوقتي</div>`;
  }else{
    visitsWrap.innerHTML = `
      ${pendingVisits.length ? `<h2 class="section-title" style="font-size:14px;">طلبات حضور محتاجة ردّك</h2>` : ''}
      ${pendingVisits.map(v=>`
        <div class="visit-request-card">
          <b>${esc(v.studentName)}</b> عايز يجي الأوضة${v.note ? ` — ${esc(v.note)}` : ''}
          <div style="margin-top:8px;display:flex;gap:8px;">
            <button class="btn small" data-visit-approve="${v.id}" style="margin-top:0;">موافق ✅</button>
            <button class="btn secondary small" data-visit-decline="${v.id}" style="margin-top:0;">مش دلوقتي ❌</button>
          </div>
        </div>
      `).join('')}
      ${recentResolvedVisits.length ? `<h2 class="section-title" style="font-size:13px;margin-top:12px;">آخر الردود</h2>` : ''}
      ${recentResolvedVisits.map(v=>`
        <div class="visit-request-card ${v.status}">
          <b>${esc(v.studentName)}</b> — ${v.status==='approved' ? 'وافقت عليه ✅' : 'اعتذرت عنه ❌'}
        </div>
      `).join('')}
    `;
    visitsWrap.querySelectorAll('[data-visit-approve]').forEach(btn=>{
      btn.onclick = async ()=>{
        const vid = btn.dataset.visitApprove;
        const v = visits.find(x=>x.id===vid);
        btn.disabled = true;
        try{
          const patch = { status:'approved', respondedAt: new Date().toISOString() };
          await updateVisitDoc(vid, patch);
          Object.assign(v, patch);
          renderTaDashboard();
        }catch(e){ console.error(e); btn.disabled=false; }
      };
    });
    visitsWrap.querySelectorAll('[data-visit-decline]').forEach(btn=>{
      btn.onclick = async ()=>{
        const vid = btn.dataset.visitDecline;
        const v = visits.find(x=>x.id===vid);
        btn.disabled = true;
        try{
          const patch = { status:'declined', respondedAt: new Date().toISOString() };
          await updateVisitDoc(vid, patch);
          Object.assign(v, patch);
          renderTaDashboard();
        }catch(e){ console.error(e); btn.disabled=false; }
      };
    });
  }

  document.getElementById('taCourseFilter').onchange = (e)=>{ taFilterCourse = e.target.value; renderTaDashboard(); };
  document.getElementById('taRefreshBtn').onclick = async (e)=>{
    const b = e.currentTarget;
    b.classList.add('spinning');
    await Promise.all([loadTickets(), loadVisits()]);
    setTimeout(()=>{ renderTaDashboard(); }, 300);
  };

  const pendWrap = document.getElementById('taTicketsPending');
  if(pending.length===0){
    pendWrap.innerHTML = `<div class="empty-state">مفيش أسئلة محتاجة رد دلوقتي 🎉</div>`;
  }else{
    pendWrap.innerHTML = pending.map(t=>taTicketCard(t)).join('');
  }
  const ansWrap = document.getElementById('taTicketsAnswered');
  ansWrap.innerHTML = answered.map(t=>taTicketCard(t)).join('');

  // wire reply image attach inputs
  panel.querySelectorAll('[data-reply-img-input]').forEach(input=>{
    const tid = input.dataset.replyImgInput;
    input.onchange = ()=>{
      const f = input.files[0];
      if(!f) return;
      if(!f.type.startsWith('image/')){ alert('الملف لازم يكون صورة'); input.value=''; return; }
      if(f.size > MAX_IMAGE_MB*1024*1024){ alert(`الصورة أكبر من ${MAX_IMAGE_MB} ميجا`); input.value=''; return; }
      taReplyImageFiles[tid] = f;
      const url = URL.createObjectURL(f);
      const previewEl = panel.querySelector(`[data-reply-img-preview="${tid}"]`);
      previewEl.innerHTML = `
        <div class="img-preview-wrap">
          <img src="${url}">
          <button type="button" class="img-remove-btn" data-reply-img-remove="${tid}">×</button>
        </div>`;
      panel.querySelector(`[data-reply-img-remove="${tid}"]`).onclick = ()=>{
        delete taReplyImageFiles[tid]; input.value=''; previewEl.innerHTML='';
      };
    };
  });

  // wire reply buttons
  panel.querySelectorAll('[data-reply-for]').forEach(btn=>{
    btn.onclick = async ()=>{
      const tid = btn.dataset.replyFor;
      const t_ = tickets.find(x=>x.id===tid);
      const textarea = panel.querySelector(`textarea[data-reply-input="${tid}"]`);
      const val = textarea.value.trim();
      if(!val) return;
      btn.disabled = true; btn.textContent = "جاري الحفظ...";
      const replyPatch = {
        reply: val,
        status: "answered",
        replyImageUrl: "",
        repliedAt: new Date().toISOString()
      };
      try{
        const pendingFile = taReplyImageFiles[tid];
        if(pendingFile){
          btn.textContent = "جاري رفع الصورة...";
          replyPatch.replyImageUrl = await uploadImage(pendingFile);
          delete taReplyImageFiles[tid];
        }
        Object.assign(t_, replyPatch);
        await updateTicketDoc(t_.id, replyPatch);
      }catch(e){
        console.error("reply save failed", e);
      }
      renderTaDashboard();
    };
  });
}
function taTicketCard(t){
  const course = config.courses.find(c=>c.id===t.courseId);
  return `
    <div class="ticket-card ${t.status==='answered'?'answered':''}">
      <div class="row-top">
        <div>
          <span class="ticket-code">${t.code}</span>
          ${t.urgency==='urgent' ? `<span class="urgent-badge">⚡ عاجل</span>` : ''}
          <div class="ticket-meta">${esc(course?course.name:'')} · من: ${esc(t.studentName)} · ${fmtDate(t.createdAt)}</div>
        </div>
        <div class="stamp ${t.status==='answered'?'answered':''}">${t.status==='answered'?'تم الرد':'قيد الانتظار'}</div>
      </div>
      <div class="ticket-msg">${esc(t.message)}</div>
      ${t.imageUrl ? `<img src="${t.imageUrl}" class="ticket-image" onclick="window.open('${t.imageUrl}','_blank')" alt="صورة المشكلة">` : ''}
      ${t.status==='answered'
        ? `<div class="ticket-reply"><b>ردك:</b><br>${esc(t.reply)}${t.replyImageUrl ? `<br><img src="${t.replyImageUrl}" class="ticket-image" onclick="window.open('${t.replyImageUrl}','_blank')" alt="صورة الرد">` : ''}</div>`
        : `<label style="margin-top:12px;">اكتب ردك</label>
           <textarea data-reply-input="${t.id}" placeholder="اكتب الرد هنا..."></textarea>
           <div class="img-attach">
             <input type="file" accept="image/*" data-reply-img-input="${t.id}">
             <div data-reply-img-preview="${t.id}"></div>
           </div>
           <button class="btn small" data-reply-for="${t.id}">ابعت الرد</button>`
      }
    </div>
  `;
}

// ===================== ADMIN =====================
function renderAdmin(){
  if(!adminAuthed){
    panel.innerHTML = `
      <h2 class="section-title">دخول الإدارة</h2>
      <div class="login-box">
        <input type="password" id="adminPass" placeholder="كلمة السر">
        <button class="btn" id="adminLoginBtn">دخول</button>
        <div id="adminLoginMsg"></div>
      </div>
    `;
    document.getElementById('adminLoginBtn').onclick = ()=>{
      const v = document.getElementById('adminPass').value;
      if(v === ADMIN_PASSWORD){ adminAuthed = true; render(); }
      else document.getElementById('adminLoginMsg').innerHTML = `<div class="msg-inline err">كلمة السر غلط</div>`;
    };
    document.getElementById('adminPass').addEventListener('keydown', e=>{
      if(e.key==='Enter') document.getElementById('adminLoginBtn').click();
    });
    return;
  }

  const totalTickets = tickets.length;
  const pendingCount = tickets.filter(t=>t.status==='pending').length;
  const answeredCount = tickets.filter(t=>t.status==='answered').length;

  panel.innerHTML = `
    <div class="row-top" style="display:flex;justify-content:space-between;align-items:center;">
      <h2 class="section-title" style="margin:0;">لوحة الإدارة</h2>
      <div style="display:flex;gap:8px;">
        <button class="refresh-btn" id="adminRefreshBtn">${icon('refresh')} تحديث</button>
        <button class="btn secondary small" id="adminLogout" style="margin-top:0;">خروج</button>
      </div>
    </div>
    <p class="section-sub">ضيف المواد، والطلاب/المعيدين بيعملوا حساباتهم بنفسهم — دورك تربط كل معيد بالمواد اللي بيدرّسها</p>
    <div class="stats-row">
      <div class="stat"><b>${totalTickets}</b>إجمالي التذاكر</div>
      <div class="stat"><b>${pendingCount}</b>محتاجة رد</div>
      <div class="stat"><b>${answeredCount}</b>اتردّت</div>
      <div class="stat"><b>${students.length}</b>طالب مسجّل</div>
      <div class="stat"><b>${tas.length}</b>معيد مسجّل</div>
    </div>

    <div class="grid-2">
      <div>
        <h2 class="section-title" style="font-size:15px;">المواد</h2>
        <label style="margin-top:0;">السنة الدراسية</label>
        <select id="newCourseYear">
          ${Object.entries(YEAR_LABELS).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}
        </select>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <input type="text" id="newCourseName" placeholder="اسم المادة الجديدة">
          <button class="btn small" id="addCourseBtn">إضافة</button>
        </div>
        <div id="coursesList" style="margin-top:14px;"></div>
      </div>
      <div>
        <h2 class="section-title" style="font-size:15px;">المعيدين المسجّلين</h2>
        <p class="hint" style="margin-top:0;">المعيدين بيعملوا حساباتهم بنفسهم من صفحة "المعيد". هنا بس تحدد كل معيد بيدرّس أنهي مادة.</p>
        <div id="tasList"></div>
      </div>
    </div>
  `;
  document.getElementById('adminLogout').onclick = ()=>{ adminAuthed=false; render(); };
  document.getElementById('adminRefreshBtn').onclick = async (e)=>{
    const b = e.currentTarget;
    b.classList.add('spinning');
    await Promise.all([loadConfig(), loadTickets(), loadTAs(), loadStudents()]);
    setTimeout(()=>{ renderAdmin(); }, 300);
  };

  document.getElementById('addCourseBtn').onclick = async ()=>{
    const input = document.getElementById('newCourseName');
    const yearSelect = document.getElementById('newCourseYear');
    const name = input.value.trim();
    if(!name) return;
    config.courses.push({ id: genId('c'), name, year: yearSelect.value });
    input.value = "";
    await saveConfig();
    renderAdmin();
  };

  // courses list (grouped by year)
  const coursesList = document.getElementById('coursesList');
  if(config.courses.length===0){
    coursesList.innerHTML = `<div class="empty-state">لسه مفيش مواد</div>`;
  }else{
    const years = ["1","2","3","4"];
    coursesList.innerHTML = years.map(y=>{
      const yearCourses = config.courses.filter(c=>(c.year||"1")===y);
      if(yearCourses.length===0) return '';
      return `
        <div style="font-size:12.5px;font-weight:700;color:#5b5138;margin:10px 0 6px;">${yearLabel(y)}</div>
        ${yearCourses.map(c=>{
          const taCount = tas.filter(t=>t.courseIds.includes(c.id)).length;
          return `
            <div class="list-item">
              <span class="name">${esc(c.name)} <span class="tag">${taCount} معيد</span></span>
              <button class="btn secondary small" data-del-course="${c.id}">حذف</button>
            </div>
          `;
        }).join('')}
      `;
    }).join('');
    coursesList.querySelectorAll('[data-del-course]').forEach(btn=>{
      btn.onclick = async ()=>{
        const cid = btn.dataset.delCourse;
        const c = config.courses.find(x=>x.id===cid);
        if(!confirm(`متأكد إنك عايز تمسح مادة "${c?c.name:''}"؟ هتتشال من كل المعيدين المرتبطين بيها.`)) return;
        config.courses = config.courses.filter(c=>c.id!==cid);
        const affected = tas.filter(t=>t.courseIds.includes(cid));
        affected.forEach(t=> t.courseIds = t.courseIds.filter(id=>id!==cid));
        try{
          await saveConfig();
          await Promise.all(affected.map(t=> updateTaDoc(t.id, { courseIds: t.courseIds })));
        }catch(e){ console.error("course delete cascade failed", e); }
        renderAdmin();
      };
    });
  }

  // tas list
  const tasList = document.getElementById('tasList');
  if(tas.length===0){
    tasList.innerHTML = `<div class="empty-state">لسه مفيش معيدين عملوا حساب</div>`;
  }else{
    tasList.innerHTML = tas.map(t=>`
      <div style="background:#fbf8ef;border:1px solid var(--paper-line);border-radius:7px;padding:10px 14px;margin-bottom:8px;">
        <div class="list-item" style="background:transparent;border:none;padding:0;margin-bottom:2px;">
          <span class="name">${esc(t.name)}</span>
          <button class="btn secondary small" data-del-ta="${t.id}" style="margin-top:0;">حذف</button>
        </div>
        <div style="font-size:12px;color:#7a7050;margin-bottom:8px;">${esc(t.email)}</div>
        <div style="font-size:12.5px;color:#7a7050;margin-bottom:4px;">المواد اللي بيدرّسها:</div>
        ${config.courses.length===0 ? `<span class="hint">ضيف مواد الأول</span>` :
          config.courses.map(c=>`
            <label class="chk-row">
              <input type="checkbox" data-ta="${t.id}" data-course="${c.id}" ${t.courseIds.includes(c.id)?'checked':''}>
              ${esc(c.name)}
            </label>
          `).join('')
        }
      </div>
    `).join('');

    tasList.querySelectorAll('[data-del-ta]').forEach(btn=>{
      btn.onclick = async ()=>{
        const tid = btn.dataset.delTa;
        const t = tas.find(x=>x.id===tid);
        if(!confirm(`متأكد إنك عايز تمسح المعيد "${t?t.name:''}"؟ مش هيقدر يدخل تاني.`)) return;
        try{
          await deleteTaDoc(tid);
          tas = tas.filter(t=>t.id!==tid);
        }catch(e){ console.error("delete ta failed", e); }
        renderAdmin();
      };
    });
    tasList.querySelectorAll('input[type=checkbox]').forEach(chk=>{
      chk.onchange = async ()=>{
        const tid = chk.dataset.ta, cid = chk.dataset.course;
        const t = tas.find(x=>x.id===tid);
        if(chk.checked){ if(!t.courseIds.includes(cid)) t.courseIds.push(cid); }
        else{ t.courseIds = t.courseIds.filter(id=>id!==cid); }
        try{
          await updateTaDoc(tid, { courseIds: t.courseIds });
        }catch(e){ console.error("update ta courses failed", e); }
      };
    });
  }
}

// ---------- in-app notifications (works while the tab is open) ----------
let notifyPollInterval = null;
const POLL_MS = 20000;

async function ensureNotificationPermission(){
  if(!('Notification' in window)) return false;
  if(Notification.permission === 'granted') return true;
  if(Notification.permission === 'denied') return false;
  try{
    const perm = await Notification.requestPermission();
    return perm === 'granted';
  }catch(e){ return false; }
}
function showNotification(title, body){
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  try{ new Notification(title, { body }); }catch(e){ console.error(e); }
}
function stopPolling(){
  if(notifyPollInterval){ clearInterval(notifyPollInterval); notifyPollInterval = null; }
}
function startTaPolling(taId){
  if(notifyPollInterval) return;
  notifyPollInterval = setInterval(async ()=>{
    const before = new Set(tickets.filter(t=>t.taId===taId && t.status==='pending').map(t=>t.id));
    await loadTickets();
    const afterTickets = tickets.filter(t=>t.taId===taId && t.status==='pending');
    const newOnes = afterTickets.filter(t=>!before.has(t.id));
    if(newOnes.length){
      newOnes.forEach(t=> showNotification('تذكرة جديدة 📩', `${t.studentName}: ${t.message.slice(0,60)}`));
      if(selectedTaId===taId) renderTaDashboard();
    }
  }, POLL_MS);
}
function startStudentPolling(studentId){
  if(notifyPollInterval) return;
  notifyPollInterval = setInterval(async ()=>{
    const before = new Set(tickets.filter(t=>t.studentId===studentId && t.status==='answered').map(t=>t.id));
    await loadTickets();
    const afterTickets = tickets.filter(t=>t.studentId===studentId && t.status==='answered');
    const newOnes = afterTickets.filter(t=>!before.has(t.id));
    if(newOnes.length){
      newOnes.forEach(t=> showNotification('المعيد ردّ على مشكلتك ✅', t.reply.slice(0,60)));
      if(selectedStudentId===studentId && studentSubtab==='mine') renderStudentDashboard();
    }
  }, POLL_MS);
}

// ---------- boot ----------
(async function init(){
  currentTab = getRole();
  await Promise.all([loadConfig(), loadTickets(), loadTAs(), loadStudents()]);

  const savedStudentId = localStorage.getItem(LS_STUDENT_KEY);
  if(savedStudentId && students.some(s=>s.id===savedStudentId)) selectedStudentId = savedStudentId;

  const savedTaId = localStorage.getItem(LS_TA_KEY);
  if(savedTaId && tas.some(t=>t.id===savedTaId)) selectedTaId = savedTaId;

  render();
})();
window.addEventListener('hashchange', ()=>{
  stopPolling();
  currentTab = getRole();
  adminAuthed = false;
  render();
});
