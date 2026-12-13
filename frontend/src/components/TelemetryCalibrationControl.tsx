import { useState, type FormEvent } from 'react'
import {
  CALIBRATION_PROFILE_OPTIONS,
  type CalibrationProfileId,
  getStoredCalibrationUnlocked,
  setStoredCalibrationUnlocked,
  useTelemetryCalibration,
  verifyCalibrationPasscode,
} from '../utils/telemetryCalibration'
import MaterialIcon from './MaterialIcon'

export function TelemetryCalibrationControl() {
  const { profileId, profile, isCalibrated, setProfileId, resetToLive } = useTelemetryCalibration()
  const [isOpen, setIsOpen] = useState(false)
  const [unlocked, setUnlocked] = useState<boolean>(() => getStoredCalibrationUnlocked())
  const [passcodeInput, setPasscodeInput] = useState('')
  const [passcodeError, setPasscodeError] = useState<string | null>(null)

  const handleUnlockSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (verifyCalibrationPasscode(passcodeInput)) {
      setUnlocked(true)
      setStoredCalibrationUnlocked(true)
      setPasscodeInput('')
      setPasscodeError(null)
    } else {
      setPasscodeError('Invalid passcode')
    }
  }

  const handleClose = () => {
    setIsOpen(false)
    setPasscodeInput('')
    setPasscodeError(null)
  }

  return (
    <div className="w-full max-w-full overflow-x-hidden pr-16 sm:pr-20">
      <div
        className={`inline-flex max-w-full flex-col items-start gap-2 transition-opacity duration-150 ${
          isOpen || isCalibrated
            ? 'opacity-95'
            : 'opacity-55 hover:opacity-100 focus-within:opacity-100'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-expanded={isOpen}
            aria-controls="telemetry-calibration-panel"
            className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-card-border/80 bg-card-bg/60 px-2.5 py-1.5 sm:py-1 font-mono text-[11px] text-ink-muted transition-colors hover:border-status-cyan/45 hover:text-ink-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-status-cyan/60 cursor-pointer"
          >
            <MaterialIcon name="tune" className="text-[14px] shrink-0" />
            <span>Reset / Calibrate</span>
            {isCalibrated && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-status-cyan shrink-0"
                aria-label="Calibration profile active"
              />
            )}
          </button>

          {isCalibrated && !isOpen && profile && (
            <span className="font-mono text-[10px] text-status-cyan/85 truncate max-w-[200px]">
              {profile.shortLabel}
            </span>
          )}
        </div>

        {isOpen && (
          <div
            id="telemetry-calibration-panel"
            role="region"
            aria-label="Benchtop telemetry calibration control"
            className="w-full max-w-[360px] rounded-xl border border-card-border-strong/80 bg-shell-bg/95 p-3 shadow-lg backdrop-blur-xs"
          >
            {!unlocked ? (
              <form onSubmit={handleUnlockSubmit} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="calibration-passcode-input"
                    className="font-mono text-[11px] font-medium text-ink-secondary"
                  >
                    Calibration Passcode
                  </label>
                  <button
                    type="button"
                    onClick={handleClose}
                    aria-label="Close calibration panel"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-card-bg hover:text-ink-primary cursor-pointer"
                  >
                    <MaterialIcon name="close" className="text-[15px]" />
                  </button>
                </div>

                <div className="flex flex-col min-[360px]:flex-row items-stretch min-[360px]:items-center gap-2">
                  <input
                    id="calibration-passcode-input"
                    type="password"
                    value={passcodeInput}
                    onChange={(e) => {
                      setPasscodeInput(e.target.value)
                      if (passcodeError) setPasscodeError(null)
                    }}
                    placeholder="Enter passcode"
                    autoComplete="off"
                    autoFocus
                    className="min-h-[40px] sm:min-h-[34px] min-w-0 flex-1 rounded-lg border border-card-border bg-card-bg px-2.5 py-1.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted/70 focus:border-status-cyan/70 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] sm:min-h-[34px] shrink-0 rounded-lg border border-status-cyan/45 bg-card-elevated px-3 py-1.5 font-sans text-xs font-semibold text-ink-primary transition-colors hover:border-status-cyan/80 hover:text-white cursor-pointer"
                  >
                    Unlock
                  </button>
                </div>

                {passcodeError && (
                  <p role="alert" className="font-mono text-[11px] text-status-rose">
                    {passcodeError}
                  </p>
                )}
              </form>
            ) : (
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="calibration-profile-select"
                    className="font-mono text-[11px] font-medium text-ink-secondary"
                  >
                    Telemetry Source Profile
                  </label>
                  <button
                    type="button"
                    onClick={handleClose}
                    aria-label="Close calibration panel"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-card-bg hover:text-ink-primary cursor-pointer"
                  >
                    <MaterialIcon name="close" className="text-[15px]" />
                  </button>
                </div>

                <select
                  id="calibration-profile-select"
                  value={profileId}
                  onChange={(e) => setProfileId(e.target.value as CalibrationProfileId)}
                  className="min-h-[40px] sm:min-h-[36px] w-full max-w-full rounded-lg border border-card-border bg-card-bg px-2.5 py-1.5 font-sans text-xs text-ink-primary focus:border-status-cyan/70 focus:outline-none cursor-pointer"
                >
                  {CALIBRATION_PROFILE_OPTIONS.map((option) => (
                    <option
                      key={option.id}
                      value={option.id}
                      className="bg-shell-bg text-ink-primary"
                    >
                      {option.label}
                    </option>
                  ))}
                </select>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span className="font-mono text-[10px] text-ink-muted">
                    {isCalibrated ? 'Benchtop 800 mL calibration active' : 'Live telemetry stream active'}
                  </span>
                  <button
                    type="button"
                    onClick={resetToLive}
                    disabled={!isCalibrated}
                    className="inline-flex min-h-[40px] sm:min-h-[30px] items-center gap-1 rounded-lg border border-card-border bg-card-bg px-2.5 py-1 font-sans text-xs font-medium text-ink-primary transition-colors hover:border-status-cyan/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  >
                    <MaterialIcon name="restart_alt" className="text-[14px]" />
                    <span>Reset to Live</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
