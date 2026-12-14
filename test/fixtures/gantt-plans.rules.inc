    // Proposal for isolated testing. Exclude ganttPlans from the legacy
    // recursive read/write rule when adding this block to the approved rules.
    function ganttProjectAllowed(projectId) {
      let project = get(/databases/$(database)/documents/projects/$(projectId)).data;
      return project.get('status', '') in ['prog', 'done']
        && project.get('progressArchived', false) == false;
    }

    function ganttActiveMember() {
      return isActiveMember() && myMember().get('status', 'active') == 'active';
    }

    function ganttDayNumber(day) {
      let parts = day.split('-');
      return int(parts[0]) * 10000 + int(parts[1]) * 100 + int(parts[2]);
    }

    function ganttDate(day) {
      return day is string && day.matches('[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])')
        && ganttCalendarDay(day);
    }

    function ganttCalendarDay(day) {
      let parts = day.split('-');
      let year = int(parts[0]);
      let month = int(parts[1]);
      let date = int(parts[2]);
      let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
      return year >= 1000 && date <= (month == 2 ? (leap ? 29 : 28) : (month in [4, 6, 9, 11] ? 30 : 31));
    }

    function ganttStageOrderShape(data) {
      let stages = data.get('stages', []);
      return stages is list && stages.size() <= 200 && stages.toSet().size() == stages.size()
        && !('無' in stages) && !('' in stages);
    }

    function ganttMetaShape(data) {
      return data.keys().hasOnly(['schemaVersion', 'rangeStart', 'rangeEnd', 'updatedAt', 'updatedBy',
          'revision', 'months', 'writeMonths', 'stages'])
        && data.schemaVersion == 1 && data.updatedBy == request.auth.uid && data.updatedAt == request.time
        && ganttDate(data.rangeStart) && ganttDate(data.rangeEnd)
        && ganttDayNumber(data.rangeStart) <= ganttDayNumber(data.rangeEnd)
        && data.revision is int && data.revision >= 0 && data.months is map && data.writeMonths is list
        && ganttStageOrderShape(data);
    }

    function ganttActualChanged(projectId) {
      let project = /databases/$(database)/documents/projects/$(projectId);
      return getAfter(project).data.get('progressMonths', {}) != get(project).data.get('progressMonths', {});
    }

    function ganttMetaUpdate(projectId, before, after) {
      let changed = after.diff(before).affectedKeys();
      return changed.hasOnly(['rangeStart', 'rangeEnd', 'updatedAt', 'updatedBy'])
        || (changed.hasOnly(['revision', 'months', 'writeMonths', 'updatedAt', 'updatedBy', 'stages'])
          && after.revision == before.revision + 1
          && (after.writeMonths.size() > 0 || changed.hasAny(['stages']) || ganttActualChanged(projectId))
          && (isAdmin() || after.writeMonths.size() <= 2)
          && after.months.diff(before.months).removedKeys().size() == 0
          && after.months.diff(before.months).changedKeys().size() == 0
          && after.months.diff(before.months).affectedKeys().hasOnly(after.writeMonths));
    }

    match /ganttPlans/{projectId} {
      allow get: if ganttActiveMember() && ganttProjectAllowed(projectId);
      allow create: if ganttActiveMember() && ganttProjectAllowed(projectId)
        && ganttMetaShape(request.resource.data) && request.resource.data.revision == 0
        && request.resource.data.months.size() == 0 && request.resource.data.writeMonths.size() == 0;
      allow update: if ganttActiveMember() && ganttProjectAllowed(projectId)
        && ganttMetaShape(request.resource.data) && ganttMetaUpdate(projectId, resource.data, request.resource.data);

      match /months/{month} {
        function linkedMonthWrite() {
          let root = /databases/$(database)/documents/ganttPlans/$(projectId);
          let before = get(root).data;
          let after = getAfter(root).data;
          let data = request.resource.data;
          return data.keys().hasOnly(['month', 'entries', 'revision', 'updatedAt', 'updatedBy'])
            && data.month == month && data.entries is list
            && data.updatedAt == request.time && data.updatedBy == request.auth.uid
            && after.updatedAt == request.time && after.updatedBy == request.auth.uid
            && after.revision == before.revision + 1 && data.revision == after.revision
            && month in after.writeMonths && after.months.get(month, false) == true;
        }

        allow get: if ganttActiveMember() && ganttProjectAllowed(projectId) && validProgressMonth(month);
        allow create, update: if ganttActiveMember() && ganttProjectAllowed(projectId)
          && validProgressMonth(month) && (isAdmin() || writableProgressMonth(month)) && linkedMonthWrite();
      }

      // Awaiting approval and a trusted close transaction. Client writes are denied.
      match /closures/{closureId} {
        allow get: if ganttActiveMember() && ganttProjectAllowed(projectId)
          && get(/databases/$(database)/documents/projects/$(projectId)).data.status == 'done';
        match /months/{month} {
          allow get: if ganttActiveMember() && ganttProjectAllowed(projectId) && validProgressMonth(month)
            && get(/databases/$(database)/documents/projects/$(projectId)).data.status == 'done';
        }
      }
    }

