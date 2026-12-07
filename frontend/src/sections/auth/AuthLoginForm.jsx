import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, InputAdornment, TextField, Typography } from '@mui/material';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlined from '@mui/icons-material/VisibilityOffOutlined';
import ArrowBackOutlined from '@mui/icons-material/ArrowBackOutlined';
import VerifiedUserRounded from '@mui/icons-material/VerifiedUserRounded';
import GppMaybeRounded from '@mui/icons-material/GppMaybeRounded';
import { useAuthContext } from '../../auth/useAuthContext';
import axios from '../../utils/axios';
import { useEffect } from 'react';
import ResetPasswordForm from './ResetPasswordForm';

const OTP_RESEND_DELAY_SECONDS = 180;

export default function AuthLoginForm() {
  const { login, logout, requiresPasswordReset, firstLoginResetToken } = useAuthContext();
  const [loginError, setLoginError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [showOtp, setShowOtp] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const otpVerified = Boolean(resetToken);
  const [showReset, setShowReset] = useState(false);
  const [otpConfirmation, setOtpConfirmation] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [isResending, setIsResending] = useState(false);
  const [resendAvailableAt, setResendAvailableAt] = useState(0);
  const [resendSecondsLeft, setResendSecondsLeft] = useState(0);
  const [recoveryUsername, setRecoveryUsername] = useState('');
  const recoveryForm = useForm({ defaultValues: { username: '' } });
  const otpForm = useForm({ defaultValues: { code: '' } });
  const { register, handleSubmit, resetField, formState: { errors, isSubmitting } } = useForm({
    defaultValues: { email: '', password: '' },
  });

  useEffect(() => {
    if (!otpVerified) return undefined;
    const timer = setTimeout(() => setShowReset(true), 1000);
    return () => clearTimeout(timer);
  }, [otpVerified]);

  useEffect(() => {
    if (!showOtp || !resendAvailableAt) return undefined;

    const timer = setInterval(() => {
      const secondsLeft = Math.max(0, Math.ceil((resendAvailableAt - Date.now()) / 1000));
      setResendSecondsLeft(secondsLeft);
      if (secondsLeft === 0) clearInterval(timer);
    }, 250);

    return () => clearInterval(timer);
  }, [showOtp, resendAvailableAt]);

  const submitForm = async (data) => {
    setLoginError('');
    try {
      if (login) await login(data.email, data.password);
      resetField('password');
    } catch (error) {
      const message = typeof error?.message === 'string' ? error.message.trim() : '';
      setLoginError(message || 'Unable to sign in. Please check your credentials and try again.');
    }
  };

  const requestOtp = async ({ username, resend = false }) => {
    setRecoveryError('');
    setIsResending(resend);
    try {
      const { data } = await axios.post('/authorization/forgot-password', {
        loginUserName: username.trim(),
      });
      if (data?.success === false) {
        throw new Error('OTP request failed');
      }
      setResendAvailableAt(Date.now() + OTP_RESEND_DELAY_SECONDS * 1000);
      setResendSecondsLeft(OTP_RESEND_DELAY_SECONDS);
      setRecoveryUsername(username.trim());
      const { message, maskedEmail } = data?.data ?? {};
      const confirmation = message || 'A password reset code has been sent to your registered email.';
      setOtpConfirmation(maskedEmail && !confirmation.includes(maskedEmail)
        ? `${confirmation} (${maskedEmail})`
        : confirmation);
      otpForm.reset();
      setResetToken('');
      setShowOtp(true);
    } catch {
      setRecoveryError('Unable to request a verification code. Please try again.');
    } finally {
      setIsResending(false);
    }
  };

  const verifyOtp = async ({ code }) => {
    try {
      const { data } = await axios.post('/authorization/validate-reset-token', {
        loginUserName: recoveryUsername,
        otp: code,
      });
      if (data?.success === false) {
        throw new Error('OTP verification failed');
      }
      const token = data?.data?.resetToken ?? data?.resetToken;
      if (typeof token !== 'string' || !token.trim()) {
        throw new Error('The server did not return a password reset token. Please request a new code.');
      }
      setResetToken(token);
    } catch (error) {
      setResetToken('');
      otpForm.setError('code', {
        type: 'server',
        message: error?.message || 'Unable to verify the code. Please try again.',
      });
    }
  };

  const fieldStyles = {
    '& .MuiInputBase-root': { fontSize: 16, backgroundColor: 'transparent' },
    '& .MuiInputLabel-root': { fontSize: 16, color: '#262626' },
    '& .MuiInput-underline:before': { borderBottomColor: '#dedede' },
    '& .MuiInput-underline:after': { borderBottomColor: '#ad2227' },
    '& .MuiInputLabel-root.Mui-focused': { color: '#ad2227' },
  };

  if (requiresPasswordReset) {
    return <ResetPasswordForm onBack={logout} resetToken={firstLoginResetToken} firstLogin />;
  }

  if (showReset) {
    return <ResetPasswordForm resetToken={resetToken} onBack={() => {
      setShowReset(false);
      setShowOtp(false);
      setShowRecovery(false);
      setResetToken('');
      setLoginError('');
      otpForm.reset();
      recoveryForm.reset();
    }} />;
  }

  if (showOtp) {
    const otpControlsDisabled = isResending || otpForm.formState.isSubmitting || otpVerified;
    const resendTime = `${Math.floor(resendSecondsLeft / 60)}:${String(resendSecondsLeft % 60).padStart(2, '0')}`;
    const closeOtpConfirmation = () => setOtpConfirmation('');
    return (
      <Box sx={{ width: '100%', color: '#303030' }}>
        <Typography component="h1" sx={{ fontSize: 30, fontWeight: 600, lineHeight: 1.3, mb: 1 }}>Verify OTP</Typography>
        <Typography sx={{ fontSize: 15, color: '#858585', mb: 3 }}>
          We’ve sent a 6-digit verification code to your email.<br />
          Please enter it below to proceed.
        </Typography>
        <Dialog open={Boolean(otpConfirmation)} onClose={closeOtpConfirmation}
          aria-labelledby="otp-confirmation-title" aria-describedby="otp-confirmation-message">
          <DialogTitle id="otp-confirmation-title">Verification code sent</DialogTitle>
          <DialogContent>
            <DialogContentText id="otp-confirmation-message">{otpConfirmation}</DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={closeOtpConfirmation} autoFocus>OK</Button>
          </DialogActions>
        </Dialog>
        <Box component="form" noValidate onSubmit={otpForm.handleSubmit(verifyOtp)}>
          <TextField label="Verification Code" placeholder="Enter 6-digit OTP" variant="standard" fullWidth
            autoComplete="one-time-code" disabled={otpControlsDisabled} sx={{ ...fieldStyles, mb: 3,
              '& .MuiInputBase-root.Mui-error': { color: 'error.main' },
            }}
            slotProps={{
              inputLabel: { shrink: true },
              htmlInput: { inputMode: 'numeric', maxLength: 6 },
              input: { endAdornment: otpForm.formState.errors.code ? (
                <InputAdornment position="end">
                  <GppMaybeRounded sx={{ color: 'error.main', fontSize: 26 }} />
                </InputAdornment>
              ) : otpVerified ? (
                <InputAdornment position="end">
                  <VerifiedUserRounded sx={{ color: '#55ad68', fontSize: 26 }} />
                </InputAdornment>
              ) : null },
            }}
            {...otpForm.register('code', {
              required: 'Verification code is required',
              pattern: { value: /^\d{6}$/, message: 'Enter a 6-digit verification code' },
              onChange: () => setResetToken(''),
            })}
            error={!!otpForm.formState.errors.code} helperText={otpForm.formState.errors.code?.message} />
          {recoveryError && <Alert severity="error" sx={{ mb: 2 }}>{recoveryError}</Alert>}
          {otpVerified && <Alert severity="success" sx={{ mb: 2 }} role="status">Verified successfully.</Alert>}
          <Button type="submit" variant="contained" fullWidth disableElevation disabled={otpControlsDisabled}
            sx={{ bgcolor: '#ad2227', '&:hover': { bgcolor: '#921d22' }, borderRadius: '4px', minHeight: 42, fontSize: 15, fontWeight: 400, textTransform: 'none' }}>
            {otpForm.formState.isSubmitting ? 'Verifying...' : 'Verify OTP'}
          </Button>
        </Box>
        <Box sx={{ mt: 3, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Typography sx={{ fontSize: 13, color: '#858585' }}>Didn’t receive the code?</Typography>
          <Button type="button" disabled={otpControlsDisabled || resendSecondsLeft > 0}
            onClick={() => requestOtp({ username: recoveryUsername, resend: true })}
            sx={{ color: '#ad2227', fontSize: 13, minWidth: 0, p: 0, textTransform: 'none' }}>
            {isResending ? 'Resending...' : 'Resend OTP'}
          </Button>
          {resendSecondsLeft > 0 && (
            <Typography role="timer" aria-label="Time until you can resend the code" sx={{ fontSize: 13, color: '#858585' }}>
              {resendTime}
            </Typography>
          )}
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2.5 }}>
          <Button type="button" startIcon={<ArrowBackOutlined sx={{ fontSize: '16px !important' }} />}
            disabled={otpControlsDisabled}
            onClick={() => {
              setShowOtp(false);
              setShowRecovery(false);
              setResetToken('');
              setRecoveryError('');
              otpForm.reset();
              recoveryForm.reset();
              setLoginError('');
            }}
            sx={{ color: '#ad2227', fontSize: 14, textTransform: 'none' }}>Back to login</Button>
        </Box>
      </Box>
    );
  }

  const passwordRecoveryEnabled = true;

  if (passwordRecoveryEnabled && showRecovery) {
    return (
      <Box sx={{ width: '100%', color: '#303030' }}>
        <Typography component="h1" sx={{ fontSize: 30, fontWeight: 600, lineHeight: 1.3, mb: 1 }}>Forgot password?</Typography>
        <Typography sx={{ fontSize: 15, color: '#858585', mb: 3 }}>
          <Box component="span" sx={{ whiteSpace: { xs: 'normal', md: 'nowrap' } }}>Enter the username associated with your account.</Box><br />
          We’ll send a verification code to your registered email address.
        </Typography>
        <Box component="form" noValidate onSubmit={recoveryForm.handleSubmit(requestOtp)}>
          <TextField label="Username" placeholder="Enter your username" variant="standard"
            autoComplete="username" fullWidth slotProps={{ inputLabel: { shrink: true } }}
            sx={{ ...fieldStyles, mb: 3 }}
            {...recoveryForm.register('username', {
              required: 'Username is required',
              validate: (value) => Boolean(value.trim()) || 'Username is required',
            })}
            error={!!recoveryForm.formState.errors.username} helperText={recoveryForm.formState.errors.username?.message} />
          {recoveryError && <Alert severity="error" sx={{ mb: 2 }}>{recoveryError}</Alert>}
          <Button type="submit" variant="contained" fullWidth disableElevation disabled={recoveryForm.formState.isSubmitting}
            sx={{ bgcolor: '#ad2227', '&:hover': { bgcolor: '#921d22' }, borderRadius: '4px', minHeight: 42, fontSize: 15, fontWeight: 400, textTransform: 'none' }}>
            {recoveryForm.formState.isSubmitting ? 'Requesting OTP...' : 'Request OTP'}
          </Button>
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2.5 }}>
          <Button type="button" startIcon={<ArrowBackOutlined sx={{ fontSize: '16px !important' }} />}
            disabled={recoveryForm.formState.isSubmitting}
            onClick={() => { setShowRecovery(false); setRecoveryError(''); }}
            sx={{ color: '#ad2227', fontSize: 14, textTransform: 'none' }}>Back to login</Button>
        </Box>
        <Typography sx={{ mt: 2.5, textAlign: 'center', fontSize: 13, color: '#858585' }}>
          Forgot your username? Contact your administrator.
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ width: '100%', color: '#303030' }}>
      <Typography component="h1" sx={{ fontSize: 30, fontWeight: 600, lineHeight: 1.3, mb: 1 }}>Welcome back</Typography>
      <Typography sx={{ fontSize: 15, color: '#858585', mb: 3 }}>Sign in to your RM Truck account.</Typography>
      <Box component="form" onSubmit={handleSubmit(submitForm)} noValidate>
        {loginError && <Alert severity="error" sx={{ mb: 2 }}>{loginError}</Alert>}
        <TextField label="Username / Email ID" variant="standard" fullWidth autoComplete="username"
          slotProps={{ inputLabel: { shrink: true } }} sx={{ ...fieldStyles, mb: 2.5 }}
          {...register('email', { required: 'Username / Email ID is required' })}
          error={!!errors.email} helperText={errors.email?.message} />
        <TextField label="Password" type={showPassword ? 'text' : 'password'} variant="standard" fullWidth
          autoComplete="current-password" sx={{ ...fieldStyles, mb: passwordRecoveryEnabled ? 0 : 2 }}
          slotProps={{ inputLabel: { shrink: true }, input: { endAdornment: (
            <InputAdornment position="end">
              <IconButton size="small" edge="end" aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((value) => !value)}>
                {showPassword ? <VisibilityOffOutlined sx={{ fontSize: 17 }} /> : <VisibilityOutlined sx={{ fontSize: 17 }} />}
              </IconButton>
            </InputAdornment>
          ) } }}
          {...register('password', { required: 'Password is required' })}
          error={!!errors.password} helperText={errors.password?.message} />
        {passwordRecoveryEnabled && (
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 1, mb: 2 }}>
            <Button type="button" aria-expanded={showRecovery} onClick={() => setShowRecovery((value) => !value)}
              sx={{ color: '#ad2227', fontSize: 14, minWidth: 0, p: 0, textTransform: 'none' }}>Forgot password?</Button>
          </Box>
        )}
        <Button type="submit" variant="contained" fullWidth disabled={isSubmitting} disableElevation
          sx={{ bgcolor: '#ad2227', '&:hover': { bgcolor: '#921d22' }, borderRadius: '4px', minHeight: 42, fontSize: 15, fontWeight: 400, textTransform: 'none' }}>
          {isSubmitting ? 'Signing in...' : 'Login'}
        </Button>
      </Box>
      <Typography sx={{ mt: 3, textAlign: 'center', fontSize: 13, color: '#858585' }}>
        Don't have an account? Contact our administrator.
      </Typography>
    </Box>
  );
}
