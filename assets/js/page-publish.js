/* Publish Studio — interactive ypkg.toml, YAMOSYPKG3 manifest, owners.toml & CLI generator */
(function () {
  'use strict';

  var R = window.YpkgRegistry;
  var NS = 'http://www.w3.org/2000/svg';
  var existingPkgs = [];
  var liveTimer = null;

  function val(id) {
    var el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  function setText(id, txt) {
    var el = document.getElementById(id);
    if (el) el.textContent = txt;
  }

  function icon(kind) {
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    var paths = kind === 'ok'
      ? ['M4.5 12.5 9.5 17.5 19.5 6.5']
      : (kind === 'bad' ? ['M6 6l12 12', 'M18 6 6 18'] : ['M12 5v9', 'M12 18h.01']);
    paths.forEach(function (d) {
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    });
    return svg;
  }

  function addCheck(box, kind, msg) {
    var div = document.createElement('div');
    div.className = 'check-item ' + kind;
    div.appendChild(icon(kind));
    var span = document.createElement('span');
    span.textContent = msg;
    div.appendChild(span);
    box.appendChild(div);
  }

  function splitCsv(s) {
    return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function tomlList(items) {
    return '[' + items.map(function (x) { return '"' + x.replace(/"/g, '') + '"'; }).join(', ') + ']';
  }

  function collect() {
    var repo = val('pubRepo').replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
    return {
      name: val('pubName') || 'mytool',
      version: val('pubVersion') || '1.0.0',
      installPath: val('pubInstallPath') || '/usr/local/bin/mytool',
      license: val('pubLicense') || 'MIT',
      repo: repo || 'needyamin/YamOS',
      owner: val('pubOwner') || 'needyamin',
      desc: val('pubDesc') || 'Native YamOS utility',
      targets: splitCsv(val('pubTargets')),
      categories: splitCsv(val('pubCategories')),
      payloadUrl: val('pubPayloadUrl') || 'https://yamos-ypkg.github.io/packages/payload/mytool'
    };
  }

  function renderOutputs(d) {
    setText('pubPvName', d.name);
    setText('pubPvVer', 'v' + d.version);
    setText('pubPvDesc', d.desc);
    setText('pubPvLic', d.license);
    setText('pubPvTargets', (d.targets.length || 0) + (d.targets.length === 1 ? ' target' : ' targets'));
    setText('pubPvTile', (d.name.charAt(0) || 'P').toUpperCase());

    var ypkgToml =
      '[package]\n' +
      'name = "' + d.name + '"\n' +
      'version = "' + d.version + '"\n' +
      'install_path = "' + d.installPath + '"\n' +
      'description = "' + d.desc.replace(/"/g, '\\"') + '"\n' +
      'license = "' + d.license + '"\n' +
      'yamos = ">=1.0.0"\n' +
      'repository = "https://github.com/' + d.repo + '"\n' +
      'categories = ' + tomlList(d.categories.length ? d.categories : ['cli']) + '\n' +
      'targets = ' + tomlList(d.targets.length ? d.targets : ['x86_64']) + '\n';

    var manifest =
      'YAMOSYPKG3\n' +
      'name=' + d.name + '\n' +
      'version=' + d.version + '\n' +
      'payload_url=' + d.payloadUrl + '\n' +
      'payload_sha256=<compute-with-sha256sum>\n' +
      'payload_sig=<ecdsa-p256-der-hex-from-make-package.sh>\n' +
      'payload_ed25519=<ed25519-128-hex-signature>\n' +
      'signer=' + d.owner + '\n';

    var owners =
      '# Authorized publishers for ' + d.name + '\n' +
      'github_users = ["' + d.owner + '"]\n' +
      'repository = "https://github.com/' + d.repo + '"\n';

    var cmds =
      '# 1. Contributor: stage PR draft (no private keys needed)\n' +
      'node tools/publish_package.mjs --pr-draft \\\n' +
      '  --name ' + d.name + ' --version ' + d.version + ' --elf build/' + d.name + '.elf \\\n' +
      '  --desc "' + d.desc.replace(/"/g, '\\"') + '" --owner ' + d.owner + ' \\\n' +
      '  --repo ' + d.repo + ' --install-path ' + d.installPath + ' \\\n' +
      '  --license ' + d.license + ' --categories ' + (d.categories.join(',') || 'cli') + '\n\n' +
      '# 2. Validate locally before opening a Pull Request\n' +
      'node tools/validate_submission.mjs --pr-base origin/main --pr-author ' + d.owner + '\n\n' +
      '# 3. Maintainer signs & verifies after PR review/merge\n' +
      'node tools/sign_registry.mjs --sign --verify\n' +
      'node tools/validate_submission.mjs --strict-signed\n';

    var map = [
      ['outYpkgToml', 'packages/' + d.name + '/' + d.version + '/ypkg.toml', ypkgToml, 'toml'],
      ['outManifest', 'packages/' + d.name + '/' + d.version + '/' + d.name + '.ypkg', manifest, 'ini'],
      ['outOwners', 'packages/' + d.name + '/owners.toml', owners, 'toml'],
      ['outCommands', 'Packaging & signing workflow', cmds, 'bash']
    ];
    map.forEach(function (entry) {
      var el = document.getElementById(entry[0]);
      if (!el) return;
      el.textContent = '';
      el.appendChild(R.makeCodeBox(entry[1], entry[2], entry[3]));
    });
  }

  function runChecks(d) {
    var checks = [];
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(d.name)) {
      checks.push(['bad', 'Package name must match ^[a-z][a-z0-9_-]{0,63}$.']);
    } else {
      checks.push(['ok', 'Package name: ' + d.name]);
    }

    if (!/^\d+\.\d+\.\d+$/.test(d.version)) {
      checks.push(['bad', 'Version must be SemVer (e.g. 1.0.0).']);
    } else {
      var ex = existingPkgs.find(function (p) { return p.name === d.name; });
      if (ex && ex.versions.indexOf(d.version) !== -1) {
        checks.push(['warn', d.name + ' v' + d.version + ' already exists in catalog — bump version for a new release.']);
      } else {
        checks.push(['ok', 'Version: ' + d.version]);
      }
    }

    if (d.installPath.charAt(0) !== '/' || d.installPath.indexOf('..') !== -1) {
      checks.push(['bad', 'Install path must be an absolute path without "..".']);
    } else if (d.installPath.indexOf('/usr/local/bin/') !== 0 && d.installPath.indexOf('/opt/yamos/packages/') !== 0) {
      checks.push(['bad', 'Install path must be under /usr/local/bin/ or /opt/yamos/packages/.']);
    } else {
      checks.push(['ok', 'Install path: ' + d.installPath]);
    }

    if (d.payloadUrl.indexOf('https://') !== 0) {
      checks.push(['bad', 'payload_url must use https:// (ypkg refuses plaintext http://).']);
    } else {
      checks.push(['ok', 'HTTPS payload URL verified.']);
    }

    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(d.repo)) {
      checks.push(['bad', 'Repository must look like owner/repo.']);
    } else {
      checks.push(['ok', 'Repository: ' + d.repo]);
    }

    return checks;
  }

  function refresh(showToast) {
    var d = collect();
    renderOutputs(d);
    var checks = runChecks(d);
    var box = document.getElementById('preflightResults');
    box.textContent = '';
    checks.forEach(function (c) { addCheck(box, c[0], c[1]); });
    var errs = checks.filter(function (c) { return c[0] === 'bad'; }).length;
    var st = document.getElementById('pubStatus');
    if (errs === 0) {
      st.className = 'pub-status ready';
      st.textContent = 'Valid & generated';
      if (showToast) R.toast('Manifests generated and validated.');
    } else {
      st.className = 'pub-status bad';
      st.textContent = errs + (errs === 1 ? ' issue to fix' : ' issues to fix');
      if (showToast) R.toast('Fix ' + errs + ' validation issue(s).');
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    ['pubName', 'pubVersion', 'pubInstallPath', 'pubLicense', 'pubRepo', 'pubOwner', 'pubDesc', 'pubTargets', 'pubCategories', 'pubPayloadUrl'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', function () {
        clearTimeout(liveTimer);
        liveTimer = setTimeout(function () { refresh(false); }, 180);
      });
    });

    document.getElementById('runPreflightBtn').addEventListener('click', function () {
      refresh(true);
    });

    var chip = document.getElementById('signChip');
    if (chip) {
      chip.addEventListener('click', function () {
        R.copyText(chip.getAttribute('data-cmd') || chip.textContent, 'Command copied');
      });
    }

    R.loadRegistryMeta().then(function (m) {
      existingPkgs = m.packages || [];
      refresh(false);
    }).catch(function () {
      refresh(false);
    });
  });
})();
