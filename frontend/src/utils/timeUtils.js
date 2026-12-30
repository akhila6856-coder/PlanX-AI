export const timeUtils = {
  // Convert "HH:mm" (24h) to "h:mm A" (12h)
  formatTime: (time24) => {
    if (!time24) return '';
    const [h, m] = time24.split(':').map(Number);
    const suffix = h >= 12 ? 'PM' : 'AM';
    let hours = h % 12;
    if (hours === 0) hours = 12;
    const minutes = m.toString().padStart(2, '0');
    return `${hours}:${minutes} ${suffix}`;
  },

  formatTimeRange: (start24, end24) => {
    if (!start24 || !end24) return '';
    return `${timeUtils.formatTime(start24)} – ${timeUtils.formatTime(end24)}`;
  },

  // Add minutes to "HH:mm" and return "HH:mm"
  addMinutes: (time24, mins) => {
    const [h, m] = time24.split(':').map(Number);
    const date = new Date();
    date.setHours(h, m, 0, 0);
    date.setMinutes(date.getMinutes() + mins);
    const newH = date.getHours().toString().padStart(2, '0');
    const newM = date.getMinutes().toString().padStart(2, '0');
    return `${newH}:${newM}`;
  },
  
  // Diff in minutes between two "HH:mm" times
  diffMinutes: (start24, end24) => {
    const [sh, sm] = start24.split(':').map(Number);
    const [eh, em] = end24.split(':').map(Number);
    return (eh * 60 + em) - (sh * 60 + sm);
  },

  // Format YYYY-MM-DD to "Thursday, Oct 9"
  formatDateHeader: (dateStr) => {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d); // Midnight local
    return date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  },

  // Format date-only "YYYY-MM-DD" (or ISO string) safely in local timezone
  formatDateLocal: (dateStr) => {
    if (!dateStr) return 'None';
    if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
      const [y, m, d] = dateStr.trim().split('-').map(Number);
      return new Date(y, m - 1, d).toLocaleDateString();
    }
    const parsed = new Date(dateStr);
    return Number.isNaN(parsed.getTime()) ? String(dateStr) : parsed.toLocaleDateString();
  },

  // Format minutes into human-readable duration (e.g., 125 -> "2h 5m", 60 -> "1h", 45 -> "45m")
  formatDuration: (totalMinutes) => {
    const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
    const hours = Math.floor(mins / 60);
    const rem = mins % 60;
    if (hours > 0 && rem > 0) return `${hours}h ${rem}m`;
    if (hours > 0) return `${hours}h`;
    return `${rem}m`;
  }
};
