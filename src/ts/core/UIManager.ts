export class UIManager
{
	public static setUserInterfaceVisible(value: boolean): void
	{
		const el = document.getElementById('ui-container');
		if (el) el.style.display = value ? 'block' : 'none';
	}

	public static setLoadingScreenVisible(value: boolean): void
	{
		const el = document.getElementById('loading-screen');
		if (el) el.style.display = value ? 'flex' : 'none';
	}

	public static setFPSVisible(value: boolean): void
	{
		const statsBox = document.getElementById('statsBox');
		if (statsBox) statsBox.style.display = value ? 'block' : 'none';
		const guiContainer = document.getElementById('dat-gui-container');
		if (guiContainer) guiContainer.style.top = value ? '48px' : '0px';
	}
}