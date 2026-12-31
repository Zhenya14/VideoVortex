
(function (global) {
  'use strict';

  const MAX_PHOTOS_PER_POST = 20;
  const STORY_DURATION = 86400000;

  // =========================
  // HELPERS
  // =========================

  function getCurrentUser() {
    return global.VVState.currentUser;
  }

  function getCurrentUserData() {
    return global.VVState.currentUserData || {};
  }

  function getAuthorName(user, userData) {
    return userData.name ||
      user.email?.split('@')[0] ||
      'Користувач';
  }

  function getAuthorData(user, userData, authorName) {
    return {
      author: authorName,
      authorUid: user.uid,
      authorAvatar: global.VV.resolveAvatarUrl(
        userData.avatar || userData.avatarId
      ),
      authorColor: global.VV.sanitizeSolidColor(
        userData.color,
        authorName
      ),
      email: user.email || ''
    };
  }

  function notify(scope, type, message, extra = {}) {
    global.VVFeedback.notify({
      scope,
      type,
      message,
      ...extra
    });
  }

  function getFilePath(name) {
    return String(name || 'file')
      .replace(/[\/\\]/g, '_')
      .replace(/[^\w.\-]/g, '_');
  }

  async function uploadFile(path, file) {
    const ref = global.storage.ref(path);

    await ref.put(file);

    return ref.getDownloadURL();
  }

  function canPost() {
    return global.VVState.canUserPost();
  }

  function getSubmitButton(form) {
    return form.querySelector('button[type="submit"]');
  }

  // Записує публікацію в основну базу та стрічку.
  // Обидва записи отримують однаковий ID.
  async function publishToDatabase(collection, feedCollection, data, options = {}) {
    const ref = global.db.ref(collection).push();
    const updates = {};

    updates[`${collection}/${ref.key}`] = data;

    if (options.addToFeed !== false && feedCollection) {
      updates[`${feedCollection}/${ref.key}`] = data;
    }

    await global.db.ref().update(updates);

    return ref.key;
  }

  // =========================
  // AI VIDEO DESCRIPTION
  // =========================

  async function generateVideoDescription(button) {
    const titleInput = document.getElementById('video-title-input');
    const descInput = document.getElementById('video-desc-input');

    const title = titleInput?.value.trim();

    if (!title) {
      notify('upload-video', 'error', 'Спочатку введіть назву відео!', {
        fields: ['#video-title-input']
      });
      return;
    }

    const originalHTML = button.innerHTML;

    try {
      button.disabled = true;

      notify(
        'upload-video',
        'loading',
        'ШІ генерує опис відео...',
        {
          dismissible: false,
          autoHideMs: 0
        }
      );

      button.innerHTML = '⏳ Генерується...';

      const response = await fetch(
        'https://us-central1-videovortex-235cd.cloudfunctions.net/generateDescription',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            text: title,
            language: 'uk'
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Помилка сервера');
      }

      if (!data?.result) {
        throw new Error('ШІ не повернув опис');
      }

      if (descInput) {
        descInput.value = data.result;

        descInput.dispatchEvent(
          new Event('input', { bubbles: true })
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

  // =========================
  // VIDEO THUMBNAIL
  // =========================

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
        const maxTime = Math.min(video.duration, 30);

        if (!Number.isFinite(maxTime) || maxTime <= 0) {
          fail('Не вдалося визначити тривалість відео');
          return;
        }

        video.currentTime = Math.random() * maxTime;
      };

      video.onseeked = () => {
        if (finished) return;

        try {
          const canvas = document.createElement('canvas');

          canvas.width = 640;
          canvas.height = 360;

          const ctx = canvas.getContext('2d');

          if (!ctx) {
            fail('Не вдалося створити Canvas');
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
              reject(new Error('Не вдалося створити обкладинку'));
            }
          }, 'image/jpeg', 0.85);

        } catch (error) {
          fail(error.message);
        }
      };

      video.onerror = () => {
        fail('Не вдалося прочитати відео');
      };

      video.src = objectUrl;
      video.load();
    });
  }

  // =========================
  // VIDEO DATA
  // =========================

  function getBanduraData() {
    const toggle = document.getElementById('video-bandura-toggle');

    if (!toggle?.checked) return null;

    const tempo = document.getElementById('bandura-tempo')?.value;
    const year = document.getElementById('bandura-year')?.value;

    return {
      style:
        document.getElementById('bandura-style')?.value || 'Соло',

      key:
        document.getElementById('bandura-key')?.value.trim() || '',

      difficulty:
        document.getElementById('bandura-difficulty')?.value ||
        'Початковий',

      tempo: tempo ? Number(tempo) : '',

      slowMode:
        Boolean(document.getElementById('bandura-slow')?.checked),

      event:
        document.getElementById('bandura-event')?.value.trim() || '',

      year: year ? Number(year) : '',

      performer:
        document.getElementById('bandura-performer')?.value.trim() || '',

      tags:
        document.getElementById('bandura-tags')?.value.trim() || '',

      markers:
        document.getElementById('bandura-markers')?.value.trim() || ''
    };
  }

  // =========================
  // VIDEO UPLOAD
  // =========================

  async function handleVideoUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const form = e.currentTarget;
    const user = getCurrentUser();
    const userData = getCurrentUserData();

    const title =
      document.getElementById('video-title-input')?.value.trim();

    const description =
      document.getElementById('video-desc-input')?.value.trim() || '';

    const videoFile =
      document.getElementById('video-file-input')?.files[0];

    const thumbFile =
      document.getElementById('thumb-file-input')?.files[0];

    const channelChoice =
      document.getElementById('upload-channel-select')?.value || 'main';

    if (!title || !videoFile) {
      notify(
        'upload-video',
        'error',
        'Виберіть відео та введіть назву',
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

    if (submitBtn) submitBtn.disabled = true;

    notify(
      'upload-video',
      'loading',
      'Завантаження відео розпочато...',
      {
        dismissible: false,
        autoHideMs: 0
      }
    );

    try {
      const ts = Date.now();
      const safeName = getFilePath(videoFile.name);

      // Відеофайл
      const videoUrl = await uploadFile(
        `videos/${user.uid}_${ts}_${safeName}`,
        videoFile
      );

      // Обкладинка
      let thumbnail = '';

      if (thumbFile) {
        thumbnail = await uploadFile(
          `thumbnails/${user.uid}_${ts}_${getFilePath(thumbFile.name)}`,
          thumbFile
        );
      } else {
        const generated = await generateVideoThumbnail(videoFile);

        thumbnail = await uploadFile(
          `thumbnails/${user.uid}_${ts}_generated.jpg`,
          generated
        );
      }

      // Канал
      const isSecond =
        channelChoice === 'second' &&
        userData.channels?.second?.name;

      const authorName = isSecond
        ? userData.channels.second.name
        : getAuthorName(user, userData);

      const autoDelete24h = Boolean(
        document.getElementById('video-autodelete-check')?.checked
      );

      const isPrivate = Boolean(
        document.getElementById('video-private-check')?.checked
      );

      const videoData = {
        title,
        description,
        url: videoUrl,
        thumbnail,

        ...getAuthorData(user, userData, authorName),

        views: 0,
        boostCount: 0,

        private: isPrivate,

        nsfw: Boolean(
          document.getElementById('video-nsfw-check')?.checked
        ),

        domainRestrict: Boolean(
          document.getElementById('video-domain-check')?.checked
        ),

        disabledComments: Boolean(
          document.getElementById('video-nocomments-check')?.checked
        ),

        autoDelete24h,

        expiresAt: autoDelete24h
          ? Date.now() + STORY_DURATION
          : null,

        banduraExtra: getBanduraData(),

        publishDate: new Date().toISOString()
      };

      // Основна база + стрічка
      const videoId = await publishToDatabase(
        'videos',
        'feed/videos',
        videoData,
        {
          addToFeed: !isPrivate
        }
      );

      console.log('Video published:', videoId);

      form.reset();

      document.getElementById('bandura-fields-box')
        ?.classList.add('hidden');

      global.VVFeedback.clear('upload-video');

      global.VV.showToast(
        'Відео успішно опубліковано!',
        'success'
      );

      global.VVRouter.navigate('home');

    } catch (error) {
      console.error('Video upload error:', error);

      notify(
        'upload-video',
        'error',
        'Помилка завантаження: ' + error.message
      );

    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  // =========================
  // PHOTO UPLOAD
  // =========================

  async function handlePhotoUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const form = e.currentTarget;
    const user = getCurrentUser();
    const userData = getCurrentUserData();

    const title =
      document.getElementById('photo-title-input')?.value.trim();

    const description =
      document.getElementById('photo-desc-input')?.value.trim() || '';

    const files =
      document.getElementById('photo-files-input')?.files;

    if (!title || !files?.length) {
      notify(
        'upload-photo',
        'error',
        'Додайте заголовок та хоча б одне фото',
        {
          fields: [
            !title ? '#photo-title-input' : null,
            !files?.length ? '#photo-files-input' : null
          ].filter(Boolean)
        }
      );

      return;
    }

    const submitBtn = getSubmitButton(form);

    if (submitBtn) submitBtn.disabled = true;

    notify(
      'upload-photo',
      'loading',
      'Публікація фото-допису...',
      {
        dismissible: false,
        autoHideMs: 0
      }
    );

    try {
      const urls = [];
      const selectedFiles = Array.from(files).slice(
        0,
        MAX_PHOTOS_PER_POST
      );

      const ts = Date.now();

      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];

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

      // Основна база + стрічка
      const photoId = await publishToDatabase(
        'photos',
        'feed/photos',
        photoData
      );

      console.log('Photo post published:', photoId);

      form.reset();

      global.VVFeedback.clear('upload-photo');

      global.VV.showToast(
        'Фото-допис опубліковано!',
        'success'
      );

      global.VVRouter.navigate('photos');

    } catch (error) {
      console.error('Photo upload error:', error);

      notify(
        'upload-photo',
        'error',
        'Помилка: ' + error.message
      );

    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  // =========================
  // ARCHIVE UPLOAD
  // =========================

  async function handleArchiveUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const user = getCurrentUser();

    const file =
      document.getElementById('archive-file-input')?.files[0];

    if (!file) {
      notify(
        'archive',
        'error',
        'Виберіть ZIP-файл',
        {
          fields: ['#archive-file-input']
        }
      );

      return;
    }

    const submitBtn = getSubmitButton(e.currentTarget);

    if (submitBtn) submitBtn.disabled = true;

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
      const url = await uploadFile(
        `archives/${user.uid}/${Date.now()}_${getFilePath(file.name)}`,
        file
      );

      const pushRef = global.db.ref(
        `users/${user.uid}/archive`
      ).push();

      await pushRef.set({
        id: pushRef.key,
        name: file.name,
        url,
        uid: user.uid,
        createdAt: Date.now()
      });

      e.currentTarget.reset();

      notify(
        'archive',
        'success',
        'ZIP-архів завантажено!'
      );

    } catch (error) {
      console.error('Archive upload error:', error);

      notify(
        'archive',
        'error',
        'Помилка завантаження архіву: ' + error.message
      );

    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  // =========================
  // STORY UPLOAD
  // =========================

  async function handleStoryUpload(e) {
    e.preventDefault();

    if (!canPost()) return;

    const form = e.currentTarget;
    const user = getCurrentUser();
    const userData = getCurrentUserData();

    const file =
      document.getElementById('story-file-input')?.files[0];

    const caption =
      document.getElementById('story-caption-input')?.value.trim() || '';

    if (!file) {
      notify(
        'story-upload',
        'error',
        'Виберіть фото або відео для історії',
        {
          fields: ['#story-file-input']
        }
      );

      return;
    }

    const submitBtn = getSubmitButton(form);

    if (submitBtn) submitBtn.disabled = true;

    notify(
      'story-upload',
      'loading',
      'Публікація історії...',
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

      await global.db.ref('stories').push({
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

      form.reset();

      global.VVFeedback.clear('story-upload');

      document.getElementById('story-upload-modal')
        ?.classList.add('hidden');

      global.VV.showToast(
        'Історію додано на 24 години!',
        'success'
      );

    } catch (error) {
      console.error('Story upload error:', error);

      notify(
        'story-upload',
        'error',
        'Помилка: ' + error.message
      );

    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  // =========================
  // UPLOAD TABS
  // =========================

  function setUploadTab(tab) {
    const tabs = ['video', 'photo', 'story'];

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

  // =========================
  // PASTE IMAGE INTO STORY
  // =========================

  function handleStoryPaste(e) {
    const modal = document.getElementById(
      'story-upload-modal'
    );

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

    e.preventDefault();

    const mimeExt = (
      imageFile.type?.split('/')[1] || 'png'
    ).replace(/[^a-z0-9]/gi, '') || 'png';

    const fileName = `clipboard_${Date.now()}.${mimeExt}`;

    const normalizedFile = new File(
      [imageFile],
      fileName,
      {
        type: imageFile.type || `image/${mimeExt}`,
        lastModified: Date.now()
      }
    );

    if (typeof DataTransfer === 'undefined') return;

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

    global.VV.showToast(
      addedMsg && addedMsg !== 'story-paste-added'
        ? addedMsg
        : 'Зображення вставлено з буфера обміну',
      'success'
    );
  }

  // =========================
  // INITIALIZATION
  // =========================

  function initUploadView() {
    initUploadTabs();

    // AI description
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

        if (!button || !uploadView.contains(button)) return;

        e.preventDefault();

        generateVideoDescription(button);
      });
    }

    // Bandura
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

    // Video form
    const videoForm = document.getElementById(
      'video-upload-form'
    );

    if (
      videoForm &&
      videoForm.dataset.bound !== '1'
    ) {
      videoForm.dataset.bound = '1';

      videoForm.addEventListener(
        'submit',
        handleVideoUpload
      );
    }

    // Photo form
    const photoForm = document.getElementById(
      'photo-upload-form'
    );

    if (
      photoForm &&
      photoForm.dataset.bound !== '1'
    ) {
      photoForm.dataset.bound = '1';

      photoForm.addEventListener(
        'submit',
        handlePhotoUpload
      );
    }

    // Archive form
    const archiveForm = document.getElementById(
      'archive-upload-form'
    );

    if (
      archiveForm &&
      archiveForm.dataset.bound !== '1'
    ) {
      archiveForm.dataset.bound = '1';

      archiveForm.addEventListener(
        'submit',
        handleArchiveUpload
      );
    }

    // Story form
    const storyForm = document.getElementById(
      'story-upload-form'
    );

    if (
      storyForm &&
      storyForm.dataset.bound !== '1'
    ) {
      storyForm.dataset.bound = '1';

      storyForm.addEventListener(
        'submit',
        handleStoryUpload
      );
    }

    // Close story modal
    const closeStoryButton = document.getElementById(
      'close-story-upload-modal'
    );

    if (
      closeStoryButton &&
      closeStoryButton.dataset.bound !== '1'
    ) {
      closeStoryButton.dataset.bound = '1';

      closeStoryButton.addEventListener('click', () => {
        global.VVFeedback.clear('story-upload');

        document.getElementById('story-upload-modal')
          ?.classList.add('hidden');
      });
    }

    // Paste image
    if (!global.__VVStoryPasteBound) {
      global.__VVStoryPasteBound = true;

      document.addEventListener(
        'paste',
        handleStoryPaste
      );
    }
  }

  // =========================
  // PUBLIC API
  // =========================

  global.VVViews = global.VVViews || {};

  global.VVViews.initUploadView = initUploadView;

})(window);
