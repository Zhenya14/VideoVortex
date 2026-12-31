
(function (global) {
  'use strict';

  // =========================================
  // CONFIGURATION
  // =========================================

  const MAX_PHOTOS_PER_POST = 20;
  const STORY_DURATION = 24 * 60 * 60 * 1000;

  const AI_DESCRIPTION_URL =
    'https://us-central1-videovortex-235cd.cloudfunctions.net/generateDescription';

  // =========================================
  // USER AND GENERAL HELPERS
  // =========================================

  function getCurrentUser() {
    return global.VVState?.currentUser || null;
  }

  function getCurrentUserData() {
    return global.VVState?.currentUserData || {};
  }

  function getAuthorName(user, userData) {
    return userData?.name ||
      user?.email?.split('@')[0] ||
      'Користувач';
  }

  function getAuthorData(user, userData, authorName) {
    return {
      author: authorName,
      authorUid: user.uid,

      authorAvatar: global.VV.resolveAvatarUrl(
        userData?.avatar || userData?.avatarId
      ),

      authorColor: global.VV.sanitizeSolidColor(
        userData?.color,
        authorName
      ),

      email: user.email || ''
    };
  }

  function notify(scope, type, message, extra = {}) {
    global.VVFeedback?.notify({
      scope,
      type,
      message,
      ...extra
    });
  }

  function showToast(message, type = 'success') {
    global.VV.showToast?.(message, type);
  }

  function getFilePath(name) {
    return String(name || 'file')
      .replace(/[\/\\]/g, '_')
      .replace(/[^\w.\-]/g, '_');
  }

  function canPost() {
    if (!getCurrentUser()) {
      notify('upload', 'error', 'Увійдіть в акаунт, щоб публікувати матеріали.');
      return false;
    }

    if (typeof global.VVState?.canUserPost !== 'function') {
      notify('upload', 'error', 'Не вдалося перевірити можливість публікації.');
      return false;
    }

    if (!global.VVState.canUserPost()) {
      return false;
    }

    return true;
  }

  function getSubmitButton(form) {
    return form?.querySelector('button[type="submit"]') || null;
  }

  function setButtonLoading(button, loading) {
    if (!button) return;

    if (loading) {
      if (!button.dataset.originalHtml) {
        button.dataset.originalHtml = button.innerHTML;
      }

      button.disabled = true;
      button.innerHTML = '⏳ Завантаження...';
    } else {
      button.disabled = false;

      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
        delete button.dataset.originalHtml;
      }
    }
  }

  function getInputValue(id) {
    return document.getElementById(id)?.value?.trim() || '';
  }

  function getCheckboxValue(id) {
    return Boolean(document.getElementById(id)?.checked);
  }

  function resetForm(form) {
    form?.reset();
  }

  // =========================================
  // STORAGE
  // =========================================

  async function uploadFile(path, file) {
    if (!global.storage) {
      throw new Error('Firebase Storage недоступний.');
    }

    if (!file) {
      throw new Error('Файл не вибрано.');
    }

    const ref = global.storage.ref(path);

    await ref.put(file);

    return await ref.getDownloadURL();
  }

  // =========================================
  // DATABASE PUBLISHING
  // =========================================

  /*
   * Порядок публікації:
   *
   * 1. Створюємо унікальний ID.
   * 2. Записуємо матеріал в основну колекцію.
   * 3. Якщо потрібно — окремо записуємо його у стрічку.
   *
   * Це важливо, оскільки Firebase Rules стрічки
   * перевіряють наявність автора в основній колекції.
   *
   * Якщо запис у стрічку не вдався, основний матеріал
   * не видаляється.
   */

  async function publishToDatabase(
    collection,
    feedCollection,
    data,
    options = {}
  ) {
    if (!global.db) {
      throw new Error('Firebase Database недоступна.');
    }

    const primaryRef = global.db.ref(collection).push();

    if (!primaryRef.key) {
      throw new Error('Не вдалося створити ID публікації.');
    }

    const id = primaryRef.key;

    // Спочатку основний запис.
    await primaryRef.set(data);

    let feedPublished = false;
    let feedError = null;

    // Потім копія у стрічку.
    if (feedCollection && options.addToFeed !== false) {
      try {
        await global.db.ref(`${feedCollection}/${id}`).set(data);
        feedPublished = true;
      } catch (error) {
        feedError = error;

        console.error(
          `VideoVortex: не вдалося додати запис до ${feedCollection}:`,
          error
        );

        /*
         * Перевіряємо, чи не встиг Firebase зберегти запис,
         * навіть якщо клієнт отримав помилку мережі.
         */
        try {
          const snapshot = await global.db
            .ref(`${feedCollection}/${id}`)
            .once('value');

          const existing = snapshot.val();

          if (
            existing &&
            existing.authorUid === data.authorUid
          ) {
            feedPublished = true;
            feedError = null;
          }
        } catch (checkError) {
          console.warn(
            'Не вдалося перевірити запис у стрічці:',
            checkError
          );
        }
      }
    }

    return {
      id,
      feedPublished,
      feedError
    };
  }

  function showPublishResult(result, type) {
    if (result.feedPublished || type === 'private') {
      return;
    }

    if (result.feedError) {
      showToast(
        'Матеріал збережено, але не вдалося додати його до стрічки. Перевірте Firebase Rules.',
        'warning'
      );
    }
  }

  // =========================================
  // AI VIDEO DESCRIPTION
  // =========================================

  async function generateVideoDescription(button) {
    const titleInput = document.getElementById('video-title-input');
    const descInput = document.getElementById('video-desc-input');

    const title = titleInput?.value.trim();

    if (!title) {
      notify(
        'upload-video',
        'error',
        'Спочатку введіть назву відео!',
        {
          fields: ['#video-title-input']
        }
      );

      return;
    }

    const originalHTML = button.innerHTML;

    try {
      button.disabled = true;
      button.innerHTML = '⏳ Генерується...';

      notify(
        'upload-video',
        'loading',
        'ШІ генерує опис відео...',
        {
          dismissible: false,
          autoHideMs: 0
        }
      );

      const response = await fetch(AI_DESCRIPTION_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          text: title,
          language: 'uk'
        })
      });

      let data;

      try {
        data = await response.json();
      } catch {
        throw new Error('Сервер повернув некоректну відповідь.');
      }

      if (!response.ok) {
        throw new Error(data?.error || 'Помилка сервера.');
      }

      if (!data?.result) {
        throw new Error('ШІ не повернув опис.');
      }

      if (descInput) {
        descInput.value = data.result;

        descInput.dispatchEvent(
          new Event('input', { bubbles: true })
        );

        descInput.dispatchEvent(
          new Event('change', { bubbles: true })
        );
      }

      notify(
        'upload-video',
        'success',
        'Опис успішно згенеровано!'
      );

    } catch (error) {
      console.error('VideoVortex AI:', error);

      notify(
        'upload-video',
        'error',
        'Помилка генерації: ' + error.message
      );

    } finally {
      button.disabled = false;
      button.innerHTML = originalHTML;
    }
  }

  // =========================================
  // VIDEO THUMBNAIL
  // =========================================

  function generateVideoThumbnail(videoFile) {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      const objectUrl = URL.createObjectURL(videoFile);

      let finished = false;

      const cleanup = () => {
        URL.revokeObjectURL(objectUrl);

        video.removeAttribute('src');
        video.load();
      };

      const fail = (message) => {
        if (finished) return;

        finished = true;
        cleanup();

        reject(new Error(message));
      };

      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;

      video.onloadedmetadata = () => {
        const duration = video.duration;

        if (!Number.isFinite(duration) || duration <= 0) {
          fail('Не вдалося визначити тривалість відео.');
          return;
        }

        const maxTime = Math.min(duration, 30);

        video.currentTime = Math.random() * maxTime;
      };

      video.onseeked = () => {
        if (finished) return;

        try {
          const canvas = document.createElement('canvas');

          const width = video.videoWidth || 640;
          const height = video.videoHeight || 360;

          const scale = Math.min(640 / width, 360 / height);

          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));

          const ctx = canvas.getContext('2d');

          if (!ctx) {
            fail('Не вдалося створити Canvas.');
            return;
          }

          ctx.drawImage(
            video,
            0,
            0,
            canvas.width,
            canvas.height
          );

          canvas.toBlob((blob) => {
            if (finished) return;

            finished = true;
            cleanup();

            if (blob) {
              resolve(blob);
            } else {
              reject(new Error('Не вдалося створити обкладинку.'));
            }
          }, 'image/jpeg', 0.85);

        } catch (error) {
          fail(error.message);
        }
      };

      video.onerror = () => {
        fail('Не вдалося прочитати відео.');
      };

      video.src = objectUrl;
      video.load();
    });
  }

  // =========================================
  // BANDURA METADATA
  // =========================================

  function getBanduraData() {
    const toggle = document.getElementById('video-bandura-toggle');

    if (!toggle?.checked) {
      return null;
    }

    const tempo = getInputValue('bandura-tempo');
    const year = getInputValue('bandura-year');

    return {
      style:
        getInputValue('bandura-style') || 'Соло',

      key:
        getInputValue('bandura-key'),

      difficulty:
        getInputValue('bandura-difficulty') || 'Початковий',

      tempo: tempo ? Number(tempo) : '',

      slowMode:
        getCheckboxValue('bandura-slow'),

      event:
        getInputValue('bandura-event'),

      year: year ? Number(year) : '',

      performer:
        getInputValue('bandura-performer'),

      tags:
        getInputValue('bandura-tags'),

      markers:
        getInputValue('bandura-markers')
    };
  }

  // =========================================
  // VIDEO UPLOAD
  // =========================================

  async function handleVideoUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const form = e.currentTarget;
    const user = getCurrentUser();
    const userData = getCurrentUserData();

    const title = getInputValue('video-title-input');
    const description = getInputValue('video-desc-input');

    const videoFile =
      document.getElementById('video-file-input')?.files?.[0];

    const thumbFile =
      document.getElementById('thumb-file-input')?.files?.[0];

    const channelChoice =
      document.getElementById('upload-channel-select')?.value || 'main';

    if (!title || !videoFile) {
      notify(
        'upload-video',
        'error',
        'Виберіть відео та введіть назву.',
        {
          fields: [
            !title ? '#video-title-input' : null,
            !videoFile ? '#video-file-input' : null
          ].filter(Boolean)
        }
      );

      return;
    }

    const submitBtn = getSubmitButton(form);

    setButtonLoading(submitBtn, true);

    notify(
      'upload-video',
      'loading',
      'Завантаження відео розпочато...',
      {
        dismissible: false,
        autoHideMs: 0
      }
    );

    let databasePublished = false;

    try {
      const ts = Date.now();
      const safeName = getFilePath(videoFile.name);

      // Завантаження відеофайлу.
      const videoUrl = await uploadFile(
        `videos/${user.uid}_${ts}_${safeName}`,
        videoFile
      );

      // Завантаження або генерація обкладинки.
      let thumbnail = '';

      if (thumbFile) {
        thumbnail = await uploadFile(
          `thumbnails/${user.uid}_${ts}_${getFilePath(thumbFile.name)}`,
          thumbFile
        );
      } else {
        try {
          const generated = await generateVideoThumbnail(videoFile);

          thumbnail = await uploadFile(
            `thumbnails/${user.uid}_${ts}_generated.jpg`,
            generated
          );
        } catch (thumbnailError) {
          console.warn(
            'Не вдалося створити мініатюру:',
            thumbnailError
          );

          // Відео можна опублікувати і без обкладинки.
          thumbnail = '';
        }
      }

      // Вибір каналу.
      const isSecondChannel =
        channelChoice === 'second' &&
        userData.channels?.second?.name;

      const authorName = isSecondChannel
        ? userData.channels.second.name
        : getAuthorName(user, userData);

      const autoDelete24h =
        getCheckboxValue('video-autodelete-check');

      const isPrivate =
        getCheckboxValue('video-private-check');

      const videoData = {
        title,
        description,

        url: videoUrl,
        thumbnail,

        ...getAuthorData(user, userData, authorName),

        views: 0,
        boostCount: 0,

        private: isPrivate,

        nsfw:
          getCheckboxValue('video-nsfw-check'),

        domainRestrict:
          getCheckboxValue('video-domain-check'),

        disabledComments:
          getCheckboxValue('video-nocomments-check'),

        autoDelete24h,

        expiresAt: autoDelete24h
          ? Date.now() + STORY_DURATION
          : null,

        banduraExtra: getBanduraData(),

        publishDate: new Date().toISOString()
      };

      // Основна база + стрічка.
      const result = await publishToDatabase(
        'videos',
        'feed/videos',
        videoData,
        {
          addToFeed: !isPrivate
        }
      );

      databasePublished = true;

      console.log('Video published:', result.id);

      if (isPrivate) {
        showToast('Приватне відео успішно збережено!', 'success');
      } else {
        showToast('Відео успішно опубліковано!', 'success');
        showPublishResult(result, 'video');
      }

      resetForm(form);

      document.getElementById('bandura-fields-box')
        ?.classList.add('hidden');

      global.VVFeedback?.clear('upload-video');

      global.VVRouter?.navigate('home');

    } catch (error) {
      console.error('Video upload error:', error);

      notify(
        'upload-video',
        'error',
        databasePublished
          ? 'Відео збережено, але виникла помилка під час завершення публікації.'
          : 'Помилка завантаження: ' + error.message
      );

    } finally {
      setButtonLoading(submitBtn, false);
    }
  }

  // =========================================
  // PHOTO UPLOAD
  // =========================================

  async function handlePhotoUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const form = e.currentTarget;
    const user = getCurrentUser();
    const userData = getCurrentUserData();

    const title = getInputValue('photo-title-input');
    const description = getInputValue('photo-desc-input');

    const files =
      document.getElementById('photo-files-input')?.files;

    if (!title || !files?.length) {
      notify(
        'upload-photo',
        'error',
        'Додайте заголовок та хоча б одне фото.',
        {
          fields: [
            !title ? '#photo-title-input' : null,
            !files?.length ? '#photo-files-input' : null
          ].filter(Boolean)
        }
      );

      return;
    }

    if (files.length > MAX_PHOTOS_PER_POST) {
      notify(
        'upload-photo',
        'error',
        `Можна додати не більше ${MAX_PHOTOS_PER_POST} фотографій в один допис.`,
        {
          fields: ['#photo-files-input']
        }
      );

      return;
    }

    const submitBtn = getSubmitButton(form);

    setButtonLoading(submitBtn, true);

    notify(
      'upload-photo',
      'loading',
      'Завантаження фотографій...',
      {
        dismissible: false,
        autoHideMs: 0
      }
    );

    let databasePublished = false;

    try {
      const urls = [];
      const selectedFiles = Array.from(files);
      const ts = Date.now();

      // Послідовне завантаження фотографій.
      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];

        notify(
          'upload-photo',
          'loading',
          `Завантаження фотографії ${i + 1} із ${selectedFiles.length}...`,
          {
            dismissible: false,
            autoHideMs: 0
          }
        );

        const url = await uploadFile(
          `photos/${user.uid}_${ts}_${i}_${getFilePath(file.name)}`,
          file
        );

        urls.push(url);
      }

      const authorName = getAuthorName(user, userData);

      const photoData = {
        title,
        description,

        images: urls,
        url: urls[0],

        ...getAuthorData(user, userData, authorName),

        publishDate: new Date().toISOString(),
        views: 0
      };

      // Основна колекція photos + стрічка feed/photos.
      const result = await publishToDatabase(
        'photos',
        'feed/photos',
        photoData
      );

      databasePublished = true;

      console.log('Photo post published:', result.id);

      showToast('Фото-допис успішно опубліковано!', 'success');
      showPublishResult(result, 'photo');

      resetForm(form);

      global.VVFeedback?.clear('upload-photo');

      global.VVRouter?.navigate('photos');

    } catch (error) {
      console.error('Photo upload error:', error);

      notify(
        'upload-photo',
        'error',
        databasePublished
          ? 'Фото-допис збережено, але виникла помилка під час завершення публікації.'
          : 'Помилка завантаження фотографій: ' + error.message
      );

    } finally {
      setButtonLoading(submitBtn, false);
    }
  }

  // =========================================
  // ARCHIVE UPLOAD
  // =========================================

  async function handleArchiveUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const form = e.currentTarget;
    const user = getCurrentUser();

    const file =
      document.getElementById('archive-file-input')?.files?.[0];

    if (!file) {
      notify(
        'archive',
        'error',
        'Виберіть ZIP-файл.',
        {
          fields: ['#archive-file-input']
        }
      );

      return;
    }

    if (
      file.type &&
      file.type !== 'application/zip' &&
      !file.name.toLowerCase().endsWith('.zip')
    ) {
      notify(
        'archive',
        'error',
        'Підтримуються лише ZIP-архіви.'
      );

      return;
    }

    const submitBtn = getSubmitButton(form);

    setButtonLoading(submitBtn, true);

    notify(
      'archive',
      'loading',
      'Завантаження ZIP-архіву...',
      {
        dismissible: false,
        autoHideMs: 0
      }
    );

    try {
      const ts = Date.now();

      const url = await uploadFile(
        `archives/${user.uid}/${ts}_${getFilePath(file.name)}`,
        file
      );

      const pushRef = global.db
        .ref(`users/${user.uid}/archive`)
        .push();

      await pushRef.set({
        id: pushRef.key,
        name: file.name,
        url,
        uid: user.uid,
        createdAt: ts
      });

      resetForm(form);

      notify(
        'archive',
        'success',
        'ZIP-архів успішно завантажено!'
      );

    } catch (error) {
      console.error('Archive upload error:', error);

      notify(
        'archive',
        'error',
        'Помилка завантаження архіву: ' + error.message
      );

    } finally {
      setButtonLoading(submitBtn, false);
    }
  }

  // =========================================
  // STORY UPLOAD
  // =========================================

  async function handleStoryUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const form = e.currentTarget;
    const user = getCurrentUser();
    const userData = getCurrentUserData();

    const file =
      document.getElementById('story-file-input')?.files?.[0];

    const caption = getInputValue('story-caption-input');

    if (!file) {
      notify(
        'story-upload',
        'error',
        'Виберіть фото або відео для історії.',
        {
          fields: ['#story-file-input']
        }
      );

      return;
    }

    const submitBtn = getSubmitButton(form);

    setButtonLoading(submitBtn, true);

    notify(
      'story-upload',
      'loading',
      'Завантаження історії...',
      {
        dismissible: false,
        autoHideMs: 0
      }
    );

    try {
      const ts = Date.now();

      const url = await uploadFile(
        `stories/${user.uid}_${ts}_${getFilePath(file.name)}`,
        file
      );

      const authorName = getAuthorName(user, userData);

      const storyRef = global.db.ref('stories').push();

      await storyRef.set({
        id: storyRef.key,

        uid: user.uid,
        name: authorName,

        avatar: global.VV.resolveAvatarUrl(
          userData.avatar || userData.avatarId
        ),

        authorColor: global.VV.sanitizeSolidColor(
          userData.color,
          authorName
        ),

        url,
        description: caption,

        type: file.type.startsWith('video/')
          ? 'video'
          : 'image',

        createdAt: ts,
        expiresAt: ts + STORY_DURATION
      });

      resetForm(form);

      global.VVFeedback?.clear('story-upload');

      document.getElementById('story-upload-modal')
        ?.classList.add('hidden');

      showToast('Історію додано на 24 години!', 'success');

    } catch (error) {
      console.error('Story upload error:', error);

      notify(
        'story-upload',
        'error',
        'Помилка публікації історії: ' + error.message
      );

    } finally {
      setButtonLoading(submitBtn, false);
    }
  }

  // =========================================
  // UPLOAD TABS
  // =========================================

  function setUploadTab(tab) {
    const tabs = ['video', 'photo', 'story'];

    if (!tabs.includes(tab)) {
      tab = 'video';
    }

    tabs.forEach((name) => {
      document.getElementById(`upload-panel-${name}`)
        ?.classList.toggle('hidden', name !== tab);

      const button = document.getElementById(
        `upload-tab-${name}`
      );

      button?.classList.toggle(
        'btn-primary',
        name === tab
      );
    });
  }

  function initUploadTabs() {
    document.querySelectorAll('[data-upload-tab]')
      .forEach((button) => {
        if (button.dataset.bound === '1') return;

        button.dataset.bound = '1';

        button.addEventListener('click', () => {
          setUploadTab(
            button.getAttribute('data-upload-tab') || 'video'
          );
        });
      });

    setUploadTab('video');
  }

  // =========================================
  // PASTE IMAGE INTO STORY
  // =========================================

  function handleStoryPaste(e) {
    const modal = document.getElementById('story-upload-modal');

    const storyInput = document.getElementById(
      'story-file-input'
    );

    if (
      !modal ||
      modal.classList.contains('hidden') ||
      !storyInput
    ) {
      return;
    }

    const clipboard = e.clipboardData;

    if (!clipboard) return;

    let imageFile = null;

    if (clipboard.items?.length) {
      for (const item of Array.from(clipboard.items)) {
        if (
          item.kind === 'file' &&
          item.type?.startsWith('image/')
        ) {
          imageFile = item.getAsFile();

          if (imageFile) break;
        }
      }
    }

    if (!imageFile && clipboard.files?.length) {
      imageFile =
        Array.from(clipboard.files).find(
          (file) => file.type?.startsWith('image/')
        ) || null;
    }

    if (!imageFile) return;

    if (
      typeof File !== 'function' ||
      typeof DataTransfer === 'undefined'
    ) {
      showToast(
        'Вставлення зображень із буфера не підтримується цим браузером.',
        'error'
      );

      return;
    }

    e.preventDefault();

    const mimeExt = (
      imageFile.type?.split('/')[1] || 'png'
    ).replace(/[^a-z0-9]/gi, '') || 'png';

    const normalizedFile = new File(
      [imageFile],
      `clipboard_${Date.now()}.${mimeExt}`,
      {
        type: imageFile.type || `image/${mimeExt}`,
        lastModified: Date.now()
      }
    );

    const dt = new DataTransfer();

    dt.items.add(normalizedFile);
    storyInput.files = dt.files;

    storyInput.dispatchEvent(
      new Event('input', { bubbles: true })
    );

    storyInput.dispatchEvent(
      new Event('change', { bubbles: true })
    );

    global.VVComponents?.syncFileInput?.(storyInput);

    const addedMsg = global.t?.('story-paste-added');

    showToast(
      addedMsg && addedMsg !== 'story-paste-added'
        ? addedMsg
        : 'Зображення вставлено з буфера обміну',
      'success'
    );
  }

  // =========================================
  // INITIALIZATION HELPERS
  // =========================================

  function bindForm(id, handler) {
    const form = document.getElementById(id);

    if (!form || form.dataset.bound === '1') {
      return;
    }

    form.dataset.bound = '1';

    form.addEventListener('submit', handler);
  }

  function bindClick(id, handler) {
    const element = document.getElementById(id);

    if (!element || element.dataset.bound === '1') {
      return;
    }

    element.dataset.bound = '1';

    element.addEventListener('click', handler);
  }

  // =========================================
  // INITIALIZATION
  // =========================================

  function initUploadView() {
    initUploadTabs();

    // AI description.
    const uploadView = document.getElementById('upload-view');

    if (
      uploadView &&
      uploadView.dataset.descriptionHandler !== '1'
    ) {
      uploadView.dataset.descriptionHandler = '1';

      uploadView.addEventListener('click', (e) => {
        const button = e.target.closest(
          '.generate-description'
        );

        if (!button || !uploadView.contains(button)) {
          return;
        }

        e.preventDefault();

        generateVideoDescription(button);
      });
    }

    // Bandura fields.
    const banduraToggle = document.getElementById(
      'video-bandura-toggle'
    );

    const banduraFields = document.getElementById(
      'bandura-fields-box'
    );

    if (
      banduraToggle &&
      banduraFields &&
      banduraToggle.dataset.bound !== '1'
    ) {
      banduraToggle.dataset.bound = '1';

      banduraToggle.addEventListener('change', () => {
        banduraFields.classList.toggle(
          'hidden',
          !banduraToggle.checked
        );
      });

      banduraFields.classList.toggle(
        'hidden',
        !banduraToggle.checked
      );
    }

    // Upload forms.
    bindForm('video-upload-form', handleVideoUpload);
    bindForm('photo-upload-form', handlePhotoUpload);
    bindForm('archive-upload-form', handleArchiveUpload);
    bindForm('story-upload-form', handleStoryUpload);

    // Close story modal.
    bindClick('close-story-upload-modal', () => {
      global.VVFeedback?.clear('story-upload');

      document.getElementById('story-upload-modal')
        ?.classList.add('hidden');
    });

    // Paste image into story.
    if (!global.__VVStoryPasteBound) {
      global.__VVStoryPasteBound = true;

      document.addEventListener(
        'paste',
        handleStoryPaste
      );
    }
  }

  // =========================================
  // PUBLIC API
  // =========================================

  global.VVViews = global.VVViews || {};

  global.VVViews.initUploadView = initUploadView;

})(window);
