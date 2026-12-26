(function() {
  var homeRequestSeq = 0;

  function forceShowShopSection() {
    var sections = document.querySelectorAll("section");
    for (var i = 0; i < sections.length; i++) {
      var sec = sections[i];
      if (sec.id === "shop") {
        sec.hidden = false;
        sec.style.display = "";
        sec.classList.remove("brand-view");
        sec.classList.add("active");
      } else {
        sec.classList.remove("active", "open");
        sec.hidden = true;
        sec.style.display = "none";
      }
    }

    var heading = document.getElementById("shopSectionHeading");
    if (heading) heading.textContent = "전체상품";

    var pdpSec = document.getElementById("productDetail");
    if (pdpSec) {
      pdpSec.classList.remove("active", "open");
      pdpSec.hidden = true;
      pdpSec.style.display = "none";
    }

    var adminSec = document.getElementById("admin");
    if (adminSec) {
      adminSec.classList.remove("active");
      adminSec.setAttribute("aria-hidden", "true");
    }

    document.body.classList.remove("modal-open", "drawer-open");
    document.documentElement.classList.remove("modal-open");
  }

  function resetHeroTrackToFirstSlide() {
    var track = document.getElementById("heroTrack");
    if (!track) return;

    var hasClones = track.querySelector('[data-clone="true"]') !== null;
    var pct = hasClones ? 100 : 0;

    track.classList.add("no-transition");
    track.style.transition = "none";
    track.style.webkitTransition = "none";
    track.style.transform = "translate3d(-" + pct + "%, 0, 0)";
    void track.offsetHeight;
    track.style.transition = "";
    track.style.webkitTransition = "";
    requestAnimationFrame(function() {
      track.classList.remove("no-transition");
    });
  }

  // Ensure any subsequent section/modal/drawer trigger (like clicking a product card) restores display/hidden states cleanly
  document.addEventListener("click", function(e) {
    var target = e.target;
    if (!target) return;

    // If user clicks a product card or size/detail trigger while #shop or #productDetail/modal was hidden by home reset,
    // allow normal handlers to run without blocking them.
    var card = target.closest && target.closest(".product-card[data-group-idx], [data-group-idx], .product-item, .product-card");
    if (card) {
      var shopSec = document.getElementById("shop");
      if (shopSec) {
        shopSec.hidden = false;
        shopSec.style.display = "";
      }
      var pdpSec = document.getElementById("productDetail");
      if (pdpSec) {
        pdpSec.hidden = false;
        pdpSec.style.display = "";
      }
      var modalOverlay = document.getElementById("sizeModalOverlay");
      if (modalOverlay) {
        modalOverlay.style.display = "";
      }
    }
  }, { capture: true });

  function handleBrandHomeClick(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }

    var seq = ++homeRequestSeq;
    forceShowShopSection();
    resetHeroTrackToFirstSlide();
    if (window.scrollY > 0) {
      window.scrollTo(0, 0);
    }

    if (typeof window.goHome === "function") {
      try {
        var res = window.goHome();
        if (res && typeof res.then === "function") {
          res.then(function() {
            if (seq === homeRequestSeq) {
              forceShowShopSection();
              resetHeroTrackToFirstSlide();
            }
          }).catch(function() {
            if (seq === homeRequestSeq) {
              forceShowShopSection();
              resetHeroTrackToFirstSlide();
            }
          });
        }
      } catch (_err) {
        forceShowShopSection();
      }
    }
  }

  window.resetHeroTrackToFirstSlide = resetHeroTrackToFirstSlide;
  window.forceShowShopSection = forceShowShopSection;

  document.addEventListener("DOMContentLoaded", function() {
    var brandBtn = document.getElementById("brandHomeBtn");
    if (brandBtn) {
      brandBtn.style.cursor = "pointer";
      brandBtn.addEventListener("click", handleBrandHomeClick);
    }
  });
})();
