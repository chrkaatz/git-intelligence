import type React from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AddRepoModal } from '../AddRepoModal';
import * as api from '../../api';

describe('AddRepoModal', () => {
  const onClose = vi.fn();
  const onSuccess = vi.fn();

  const renderModal = (props?: Partial<React.ComponentProps<typeof AddRepoModal>>) =>
    render(
      <AddRepoModal
        isOpen
        onClose={onClose}
        onSuccess={onSuccess}
        projectId="project-1"
        {...props}
      />
    );

  const repository = { id: 'repo-1', projectId: 'project-1', path: '/tmp/repo', name: 'repo' };
  const chooseUpload = () => fireEvent.click(screen.getByRole('button', { name: 'Upload ZIP' }));

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  describe('clone', () => {
    const startCloning = () => {
      renderModal();
      fireEvent.change(screen.getByLabelText('Repository URL *'), {
        target: { value: ' https://host/repo.git ' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Clone Repository' }));
    };

    it('shows the progress and opens the repository when it is done', async () => {
      const startSpy = vi.spyOn(api, 'startClone').mockResolvedValue({
        id: 'clone-1',
        status: 'running',
        step: 'Receiving objects',
        progress: 42,
      });
      vi.spyOn(api, 'getCloneStatus').mockResolvedValue({
        id: 'clone-1',
        status: 'completed',
        repository,
      });
      startCloning();

      expect(startSpy).toHaveBeenCalledWith('project-1', 'https://host/repo.git', undefined);
      expect(await screen.findByText('Receiving objects')).toBeTruthy();
      expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('42');

      await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(repository), { timeout: 3000 });
      expect(onClose).toHaveBeenCalled();
    });

    it('shows why it failed and stays open', async () => {
      vi.spyOn(api, 'startClone').mockResolvedValue({
        id: 'clone-1',
        status: 'failed',
        error: 'No access',
      });
      startCloning();

      expect(await screen.findByText('No access')).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Repository URL *')).toHaveProperty(
        'value',
        ' https://host/repo.git '
      );
    });

    it('cancels the clone, but not with a click next to the dialog', async () => {
      vi.spyOn(api, 'startClone').mockResolvedValue({ id: 'clone-1', status: 'running' });
      vi.spyOn(api, 'getCloneStatus').mockResolvedValue({ id: 'clone-1', status: 'running' });
      const cancelSpy = vi.spyOn(api, 'cancelClone').mockResolvedValue();
      startCloning();
      await waitFor(() => expect(api.startClone).toHaveBeenCalled());

      fireEvent.click(document.querySelector('.fixed') as Element);
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(cancelSpy).toHaveBeenCalledWith('clone-1'));
      expect(onClose).toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();
    });
  });

  it('offers all ways to add a repository', () => {
    renderModal();
    expect(screen.getByLabelText('Repository URL *')).toBeTruthy();
    chooseUpload();

    expect(screen.getByText('Add Repository to Project')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload ZIP' }).getAttribute('type')).toBe('button');
    expect(screen.getByRole('button', { name: 'Local Folder' }).getAttribute('type')).toBe(
      'button'
    );
    expect(screen.getByText('Repository Archive (.zip)')).toBeTruthy();
  });

  it('switches to local folder mode', () => {
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Local Folder' }));

    expect(screen.getByText('Repository Folder Path *')).toBeTruthy();
    expect(screen.queryByText('Repository Archive (.zip)')).toBeNull();
  });

  it('calls uploadRepository when submitting in upload mode', async () => {
    const uploadSpy = vi.spyOn(api, 'uploadRepository').mockResolvedValue({
      id: 'repo-1',
      projectId: 'project-1',
      path: '/tmp/repo',
      name: 'repo',
    });

    renderModal();
    chooseUpload();

    const file = new File(['dummy'], 'repo.zip', { type: 'application/zip' });
    const input = screen.getByLabelText(/upload a file/i) as HTMLInputElement;

    // Trigger the hidden file input via change event
    fireEvent.change(input, { target: { files: [file] } });

    fireEvent.click(screen.getByRole('button', { name: 'Upload Repository' }));

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledTimes(1);
    });

    expect(onSuccess).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('calls addRepository when submitting in local folder mode', async () => {
    const addSpy = vi.spyOn(api, 'addRepository').mockResolvedValue({
      id: 'repo-1',
      projectId: 'project-1',
      path: '/tmp/repo',
      name: 'repo',
    });

    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Local Folder' }));

    const pathInput = screen.getByLabelText('Repository Folder Path *');
    fireEvent.change(pathInput, { target: { value: '/tmp/repo' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add Repository' }));

    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledTimes(1);
      expect(addSpy).toHaveBeenCalledWith('project-1', '/tmp/repo', undefined, false);
    });

    expect(onSuccess).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('disables submit when required inputs are missing', () => {
    renderModal();
    expect(screen.getByRole('button', { name: 'Clone Repository' })).toHaveProperty(
      'disabled',
      true
    );
    chooseUpload();

    // Upload mode: disabled when no file is selected
    expect(screen.getByRole('button', { name: 'Upload Repository' })).toHaveProperty(
      'disabled',
      true
    );

    // Local mode: disabled when no path is provided
    fireEvent.click(screen.getByRole('button', { name: 'Local Folder' }));
    expect(screen.getByRole('button', { name: 'Add Repository' })).toHaveProperty('disabled', true);
  });

  it('does not render when closed', () => {
    render(
      <AddRepoModal isOpen={false} onClose={onClose} onSuccess={onSuccess} projectId="project-1" />
    );

    expect(screen.queryByText('Add Repository to Project')).toBeNull();
  });
});
