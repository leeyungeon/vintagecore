(function() {
      function checkNoticeBoxes() {
        var boxes = Array.prototype.slice.call(document.querySelectorAll('.notice-checkbox'));
        var allChecked = boxes.length > 0 && boxes.every(function(cb) { return cb.checked; });
        var btn = document.getElementById('enterShopBtn');
        var warn = document.getElementById('noticeWarn');
        if (btn) btn.disabled = !allChecked;
        if (warn) warn.style.display = allChecked ? 'none' : 'block';
        return allChecked;
      }

      window.updateNoticeButton = checkNoticeBoxes;

      window.enterShop = function() {
        if (!checkNoticeBoxes()) {
          alert('모든 공지 항목에 체크하셔야 입장할 수 있습니다.');
          return;
        }
        var overlay = document.getElementById('noticeOverlay');
        if (overlay) overlay.classList.add('hidden');
        document.body.classList.remove('modal-open');
      };

      window.openNotice = function() {
        if (typeof window.closeCategoryDrawer === 'function') {
          window.closeCategoryDrawer();
        } else {
          document.body.classList.remove('drawer-open');
        }
        var overlay = document.getElementById('noticeOverlay');
        if (overlay) overlay.classList.remove('hidden');
        document.body.classList.add('modal-open');
        checkNoticeBoxes();
      };

      document.addEventListener('change', function(e) {
        if (e.target && e.target.classList && e.target.classList.contains('notice-checkbox')) {
          checkNoticeBoxes();
        }
      });

      document.addEventListener('DOMContentLoaded', checkNoticeBoxes);
    })();
